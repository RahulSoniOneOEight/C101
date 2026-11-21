"""Validate CHG-020 scope decisions, candidate-bound gate evidence and release separately.

Passing a scope decision alone never marks a release gate as passed. This checks
the structure and integrity of human evidence records; it cannot attest that
their linked test results or human identities are authentic.
"""

from __future__ import annotations

import hashlib
import re
from collections import defaultdict
from pathlib import Path
from typing import Any

import yaml


ROOT = Path(__file__).resolve().parents[1]
CHANGE = ROOT / "client-projects" / "client101" / "changes" / "CHG-020.yaml"
LEDGER = ROOT / "client-projects" / "client101" / "changes" / "CHG-020-approvals.yaml"
PACK = ROOT / "docs" / "architecture" / "production-transition-decision-pack.md"
ALLOWED = {"approved", "approved-with-amendment", "rejected", "deferred"}
PASSING = {"approved"}
RELEASE_DECISION = "D-020-12"
EXPECTED_REVISION = 5
CONSOLIDATED_SCOPE = "D-020-01..D-020-11 implementation-scope"
HEX64 = re.compile(r"[0-9a-fA-F]{64}")

# gate_status key -> roles required to accept evidence for this gate.
GATE_OWNER = {
    "production-environment": "D-020-01",
    "G1-identity": "D-020-02",
    "G2-cart": "D-020-04",
    "G3-order": "D-020-03",
    "G4-inventory": "D-020-05",
    "G5-logistics": "D-020-06",
    "G6-returns": "D-020-07",
    "G7-seller": "D-020-08",
    "G8-administration": "D-020-09",
    "security-privacy": "D-020-10",
    "reliability-observability": "D-020-11",
    "backup-recovery": "D-020-11",
    "accessibility": "D-020-08",
    "rollback": "D-020-11",
    "uat": RELEASE_DECISION,
}


def load(path: Path) -> dict[str, Any]:
    value = yaml.safe_load(path.read_text(encoding="utf-8"))
    assert isinstance(value, dict), f"{path} must contain a mapping"
    return value


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest().upper()


def candidate_hash(candidate: Any) -> str | None:
    """Require a frozen, hash-checked manifest before accepting gate evidence."""
    if candidate is None:
        return None
    assert isinstance(candidate, dict), "release_candidate must be a mapping"
    ref = candidate["manifest_path"]
    assert isinstance(ref, str) and ref, "manifest_path is required"
    relative = Path(ref)
    assert not relative.is_absolute() and ".." not in relative.parts, "unsafe manifest_path"
    manifest_path = (ROOT / relative).resolve()
    assert manifest_path.is_relative_to(ROOT.resolve()), "manifest_path escapes repository"
    assert manifest_path.is_file(), "candidate manifest is missing"
    digest = sha256(manifest_path)
    assert candidate["manifest_sha256"] == digest, "candidate manifest hash is stale"
    manifest = load(manifest_path)
    assert isinstance(manifest["source_tag"], str) and manifest["source_tag"].strip()
    assert re.fullmatch(r"[0-9a-fA-F]{40}", manifest["source_commit"])
    assert isinstance(manifest["registry_images"], dict) and manifest["registry_images"]
    for image in manifest["registry_images"].values():
        assert isinstance(image, str) and re.fullmatch(r".+@sha256:[0-9a-fA-F]{64}", image)
    assert isinstance(manifest["migrations"], list) and manifest["migrations"]
    assert all(isinstance(m, str) and m.strip() for m in manifest["migrations"])
    assert HEX64.fullmatch(manifest["flutter_sha256"])
    return digest


def main() -> None:
    change = load(CHANGE)
    ledger = load(LEDGER)
    assert change["change_id"] == ledger["change_id"] == "CHG-020"
    assert change["revision"] == ledger["decision_pack_revision"] == EXPECTED_REVISION
    assert change["approval_required"] is True

    hashes = ledger["revision_hashes"]
    assert hashes["decision_pack_sha256"] == sha256(PACK), "decision-pack hash is stale"
    assert hashes["change_contract_sha256"] == sha256(CHANGE), "Change Contract hash is stale"

    required = {item["id"]: set(item["required_roles"]) for item in ledger["decisions"]}
    contract_roles = {d: set(r) for d, r in change["decision_approval_roles"].items()}
    assert required == contract_roles, "ledger and Change Contract roles differ"
    assert set(change["decisions"]) == set(required), "decision set mismatch"
    assert set(ledger["gate_status"]) == set(GATE_OWNER) | {"production-release"}

    union_roles = set().union(*required.values())
    assert set(change["required_approvals"]) == union_roles, "required_approvals incomplete"

    release_roles = set(change["release_authorization"]["required_roles"])
    assert release_roles == required[RELEASE_DECISION], "release roles must equal D-020-12 roles"

    for request in ledger.get("owner_requests", []):
        assert request["requester"].strip()

    amendments = {a["id"]: a for a in ledger.get("governance_amendments", [])}
    release_waiver = amendments.get("AMD-020-01")
    if release_waiver:
        assert release_waiver["scope"] == "release-independence"
        assert release_waiver["status"] == "approved"
        assert release_waiver["approved_by"].strip()
        assert release_waiver["disclosure"].strip()
        assert release_waiver["residual_risk"].strip()
        assert change["release_authorization"].get("independence") == (
            "waived-by-amendment-AMD-020-01"
        ), "contract must record the release-independence waiver"
        assert ledger["release_authorization"].get("independence") == (
            "waived-by-amendment-AMD-020-01"
        ), "ledger must record the release-independence waiver"
        assert (ledger.get("single_owner_accountability") or {}).get(
            "release_independence"
        ) == "waived-by-amendment-AMD-020-01", "single-owner record must disclose the waiver"
    else:
        assert change["release_authorization"].get("independence") is None, (
            "contract claims a waiver but no amendment is recorded"
        )

    single_owner = ledger.get("single_owner_accountability") or {}
    model = change.get("approval_model") or {}
    consolidated_enabled = single_owner.get("enabled") is True
    if consolidated_enabled:
        assert model.get("consolidated_scope_approval") is True, (
            "contract does not permit consolidated owner approval"
        )
        assert single_owner["accountable_owner"] == model["owner"], "owner identity mismatch"
        assert single_owner["scope"] == CONSOLIDATED_SCOPE, "consolidated scope changed"
        assert single_owner["independence"] == "none-within-organisation"
    else:
        assert model.get("consolidated_scope_approval") is not True, (
            "contract claims consolidation but ledger disables it"
        )

    outcomes: dict[str, set[str]] = defaultdict(set)
    blocking: list[str] = []
    seen: set[tuple[str, str]] = set()
    names: dict[tuple[str, str], str] = {}

    def record_outcome(decision: str, role: str, outcome: str, name: str) -> None:
        assert decision in required, f"unknown decision: {decision}"
        assert role in required[decision], f"{role} cannot approve {decision}"
        assert (decision, role) not in seen, f"duplicate approval: {decision}/{role}"
        assert outcome in ALLOWED
        assert outcome != "approved-with-amendment", (
            "incorporate the amendment into a new reviewed revision before approval"
        )
        assert isinstance(name, str) and name.strip(), "named approver required"
        seen.add((decision, role))
        names[(decision, role)] = name.strip().casefold()
        if outcome in PASSING:
            outcomes[decision].add(role)
        else:
            blocking.append(f"{decision}/{role}={outcome}")

    for approval in ledger["approval_records"]:
        assert approval["revision"] == EXPECTED_REVISION
        assert approval["document_sha256"] == hashes["decision_pack_sha256"]
        assert approval["change_contract_sha256"] == hashes["change_contract_sha256"]
        assert approval["evidence"].strip()
        assert approval["timestamp_utc"].endswith("Z")
        record_outcome(
            approval["decision_id"], approval["approver"]["role"],
            approval["outcome"], approval["approver"]["name"],
        )

    for batch in ledger.get("batch_approval_records", []):
        assert batch["revision"] == EXPECTED_REVISION
        assert batch["document_sha256"] == hashes["decision_pack_sha256"]
        assert batch["change_contract_sha256"] == hashes["change_contract_sha256"]
        assert batch["approver"].strip()
        assert batch["authorization_evidence"].strip()
        assert batch["evidence"].strip()
        assert batch["timestamp_utc"].endswith("Z")
        authorized_roles = set(batch["authorized_roles"])
        batch_decisions: set[str] = set()
        for item in batch["decision_records"]:
            decision = item["decision_id"]
            assert decision not in batch_decisions, f"duplicate batch decision: {decision}"
            assert decision != RELEASE_DECISION, "D-020-12 requires a separate decision"
            batch_decisions.add(decision)
            roles = set(item["roles"])
            assert roles == required[decision], f"incomplete role set for {decision}"
            assert roles <= authorized_roles, f"approver lacks a recorded role for {decision}"
            for role in roles:
                record_outcome(decision, role, item["outcome"], batch["approver"])

    consolidated = 0
    for record in ledger.get("consolidated_approval_records", []):
        assert consolidated_enabled, "consolidated approval without declared single-owner model"
        assert record["approver"] == single_owner["accountable_owner"], (
            "consolidated approver is not the accountable owner"
        )
        assert record["independent"] is False, "consolidated approval cannot claim independence"
        assert record["revision"] == EXPECTED_REVISION
        assert record["document_sha256"] == hashes["decision_pack_sha256"]
        assert record["change_contract_sha256"] == hashes["change_contract_sha256"]
        assert record["evidence"].strip()
        assert record["timestamp_utc"].endswith("Z")
        consolidated_decisions: set[str] = set()
        for item in record["decision_records"]:
            decision = item["decision_id"]
            assert decision != RELEASE_DECISION, "D-020-12 cannot be consolidated"
            assert decision not in consolidated_decisions, f"duplicate consolidated decision: {decision}"
            consolidated_decisions.add(decision)
            roles = set(item["roles"])
            assert roles == required[decision], f"incomplete role set for {decision}"
            for role in roles:
                record_outcome(decision, role, item["outcome"], record["approver"])
            consolidated += 1

    implementation_decisions = set(required) - {RELEASE_DECISION}
    implementation_approved = all(
        required[d] <= outcomes[d]
        and not any(item.startswith(f"{d}/") for item in blocking)
        for d in implementation_decisions
    )

    frozen_candidate = candidate_hash(ledger.get("release_candidate"))
    accepted_gates: set[str] = set()
    for record in ledger.get("gate_acceptance_records", []):
        gate = record["gate_id"]
        assert gate in GATE_OWNER, f"unknown gate: {gate}"
        assert gate not in accepted_gates, f"duplicate gate acceptance: {gate}"
        owner = GATE_OWNER[gate]
        assert required[owner] <= outcomes[owner], f"{gate} scope decision is not approved"
        assert not any(item.startswith(f"{owner}/") for item in blocking), (
            f"{gate} scope decision is blocked"
        )
        assert frozen_candidate is not None, "gate acceptance needs a frozen candidate"
        assert record["candidate_sha256"] == frozen_candidate, "gate candidate mismatch"
        assert record["revision"] == EXPECTED_REVISION
        assert record["document_sha256"] == hashes["decision_pack_sha256"]
        assert record["change_contract_sha256"] == hashes["change_contract_sha256"]
        assert record["outcome"] == "pass", "only accepted passes belong in gate_acceptance_records"
        for field in ("evidence_refs", "test_runs", "negative_tests"):
            assert isinstance(record.get(field), list) and record[field], f"{gate} needs {field}"
            assert all(isinstance(ref, str) and ref.strip() for ref in record[field])
        if gate.startswith("G") or gate == "uat":
            assert record.get("uat_refs"), f"{gate} needs named UAT evidence"
        signoffs = record["approvals"]
        roles = [item["role"] for item in signoffs]
        assert len(roles) == len(set(roles)), f"duplicate gate reviewer role: {gate}"
        assert set(roles) == required[GATE_OWNER[gate]], f"{gate} needs its accountable roles"
        reviewers = set()
        for item in signoffs:
            assert item["outcome"] == "approved", f"{gate} has an unapproved review"
            assert item["name"].strip() and item["timestamp_utc"].endswith("Z")
            reviewers.add(item["name"].strip().casefold())
        if consolidated_enabled:
            assert record.get("review_independence") == "none", (
                f"{gate} must disclose non-independent review"
            )
            assert single_owner["accountable_owner"].casefold() in reviewers, (
                f"{gate} needs accountable-owner acceptance"
            )
            minimum_reviewers = 1
        else:
            minimum_reviewers = 2
        assert len(reviewers) >= minimum_reviewers, f"{gate} needs human review"
        accepted_gates.add(gate)

    waived_gates: set[str] = set()
    for waiver in ledger.get("gate_waivers", []):
        assert waiver["status"] == "accepted-risk-not-pass", (
            "gate waivers must be recorded as accepted risk, not pass"
        )
        assert waiver["owner"] == (ledger.get("single_owner_accountability") or {}).get(
            "accountable_owner"
        ), "gate waiver owner must be the accountable owner"
        assert waiver["approved_at_utc"].endswith("Z")
        assert waiver["disclosure"].strip()
        assert waiver["residual_risk"].strip()
        for gate in waiver["gate_ids"]:
            assert gate in GATE_OWNER, f"unknown gate waiver: {gate}"
            assert gate not in waived_gates, f"duplicate gate waiver: {gate}"
            waived_gates.add(gate)

    assert not (accepted_gates & waived_gates), "a gate cannot be both passed and waived"
    if waived_gates:
        assert release_waiver, "gate waivers require amendment AMD-020-01"

    all_gates_release_eligible = (accepted_gates | waived_gates) == set(GATE_OWNER)
    all_gate_evidence_passed = accepted_gates == set(GATE_OWNER)

    outstanding = {
        decision: sorted(required[decision] - outcomes[decision])
        for decision in required
        if required[decision] - outcomes[decision]
    }
    release_blocking = any(item.startswith(f"{RELEASE_DECISION}/") for item in blocking)
    release_approved = required[RELEASE_DECISION] <= outcomes[RELEASE_DECISION]
    if release_approved and not release_blocking:
        assert implementation_approved and all_gates_release_eligible, (
            "production release cannot be authorized while gates remain open"
        )
        release_signers = {names[(RELEASE_DECISION, role)] for role in release_roles}
        if release_waiver:
            assert release_waiver["approved_by"].casefold() in release_signers, (
                "release signer must match the recorded amendment owner"
            )
        else:
            assert len(release_signers) >= 2, (
                "production release needs an independent security reviewer"
            )
    production_release_authorized = (
        release_approved and not release_blocking
        and implementation_approved and all_gates_release_eligible
    )

    expected_gates: dict[str, str] = {
        key: (
            "pass"
            if key in accepted_gates
            else "accepted-risk" if key in waived_gates else "blocked"
        )
        for key in GATE_OWNER
    }
    expected_gates["production-release"] = "authorized" if production_release_authorized else "blocked"

    for key, expected in expected_gates.items():
        assert ledger["gate_status"][key] == expected, f"gate_status[{key}] should be {expected}"

    if production_release_authorized:
        change_status = ledger_status = "production-release-authorized"
        release_status = "authorized"
    elif implementation_approved and all_gates_release_eligible:
        change_status = "gate-waivers-recorded-awaiting-release-decision"
        ledger_status = "gate-waivers-recorded"
        release_status = "awaiting-release-authorization"
    elif implementation_approved:
        change_status = "implementation-scope-approved-awaiting-gate-evidence"
        ledger_status = "implementation-scope-approved"
        release_status = "not-requested"
    else:
        change_status = "proposed-awaiting-human-approval"
        ledger_status = "awaiting-human-review"
        release_status = "not-requested"

    assert ledger["status"] == ledger_status, f"ledger status should be {ledger_status}"
    assert change["status"] == change_status, f"Change Contract status should be {change_status}"
    assert ledger["production_release_authorized"] is production_release_authorized
    assert change["production_release_authorized"] is production_release_authorized
    assert change["decision_approval"]["runtime_implementation_authorized"] is implementation_approved
    assert change["decision_approval"]["production_release_authorized"] is production_release_authorized
    assert change["release_authorization"]["status"] == release_status
    assert ledger["release_authorization"]["status"] == release_status
    if not production_release_authorized:
        assert ledger["release_authorization"]["released_candidate"] is None
        assert change["release_authorization"]["released_candidate"] is None
    else:
        assert ledger["release_authorization"]["released_candidate"] == frozen_candidate
        assert change["release_authorization"]["released_candidate"] == frozen_candidate

    print(
        f"CHG-020 Revision {EXPECTED_REVISION} ledger valid: {len(seen)} role outcomes "
        f"recorded ({consolidated} consolidated decisions)."
    )
    print(f"Outstanding decision/role approvals: {sum(len(r) for r in outstanding.values())}")
    for decision, roles in outstanding.items():
        print(f"- {decision}: {', '.join(roles)}")
    print(f"Implementation scope approved: {'YES' if implementation_approved else 'NO'}")
    print(f"Candidate-bound gate evidence accepted: {len(accepted_gates)}/{len(GATE_OWNER)}")
    print(f"Gates waived as accepted risk: {len(waived_gates)}/{len(GATE_OWNER)}")
    print(f"Production release authorized: {'YES' if production_release_authorized else 'NO'}")


if __name__ == "__main__":
    main()
