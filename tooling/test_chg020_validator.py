"""CHG-020 release guards: no release or gate pass from chat, role approvals or fake status."""

from __future__ import annotations

import contextlib
import copy
import importlib.util
import io
import tempfile
from pathlib import Path

import yaml


ROOT = Path(__file__).resolve().parents[1]
VALIDATOR = ROOT / "tooling" / "validate_chg020_approvals.py"
CHANGE = ROOT / "client-projects" / "client101" / "changes" / "CHG-020.yaml"
LEDGER = ROOT / "client-projects" / "client101" / "changes" / "CHG-020-approvals.yaml"
PACK = ROOT / "docs" / "architecture" / "production-transition-decision-pack.md"


def load_module():
    spec = importlib.util.spec_from_file_location("validate_chg020", VALIDATOR)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def approval(ledger: dict, decision: str, role: str, outcome: str) -> dict:
    hashes = ledger["revision_hashes"]
    return {
        "decision_id": decision,
        "approver": {"name": "Test Reviewer", "role": role},
        "outcome": outcome,
        "evidence": "Negative-test fixture; not a real approval.",
        "timestamp_utc": "2026-10-08T00:00:00Z",
        "revision": ledger["decision_pack_revision"],
        "document_sha256": hashes["decision_pack_sha256"],
        "change_contract_sha256": hashes["change_contract_sha256"],
    }


def run_validator(module, ledger: dict) -> tuple[bool, str]:
    with tempfile.TemporaryDirectory() as tmp:
        tmp_change = Path(tmp) / "CHG-020.yaml"
        tmp_pack = Path(tmp) / "pack.md"
        tmp_ledger = Path(tmp) / "ledger.yaml"
        tmp_change.write_bytes(CHANGE.read_bytes())
        tmp_pack.write_bytes(PACK.read_bytes())
        tmp_ledger.write_text(yaml.safe_dump(ledger), encoding="utf-8")
        module.CHANGE = tmp_change
        module.LEDGER = tmp_ledger
        module.PACK = tmp_pack
        buffer = io.StringIO()
        try:
            with contextlib.redirect_stdout(buffer):
                module.main()
        except AssertionError as error:
            return False, str(error)
        return True, buffer.getvalue()


def main() -> None:
    module = load_module()
    base = yaml.safe_load(LEDGER.read_text(encoding="utf-8"))

    # Case A: only the release decision approved while gates remain open -> must be rejected.
    case_a = copy.deepcopy(base)
    case_a["gate_waivers"] = []
    case_a["gate_status"] = {key: "blocked" for key in case_a["gate_status"]}
    case_a["approval_records"] = [
        approval(base, "D-020-12", role, "approved")
        for role in ["release-authority", "executive-sponsor", "security"]
    ]
    ok, message = run_validator(module, case_a)
    assert not ok, "validator accepted a release before gates passed"
    assert "gates remain open" in message, f"unexpected failure: {message}"
    print("PASS A: release approved ahead of gates is rejected.")

    # Case B: release decision explicitly rejected -> stays unauthorized, ledger remains valid.
    case_b = copy.deepcopy(base)
    case_b["approval_records"] = [approval(base, "D-020-12", "release-authority", "rejected")]
    ok, output = run_validator(module, case_b)
    assert ok, f"validator rejected an explicit release denial: {output}"
    assert "Production release authorized: NO" in output
    print("PASS B: rejected release decision keeps production unauthorized.")

    # Even if every role is *claimed* to approve every decision, missing
    # candidate-bound evidence must prevent release and gate passes.
    case_c = copy.deepcopy(base)
    case_c["consolidated_approval_records"] = []
    case_c["gate_waivers"] = []
    case_c["gate_status"] = {key: "blocked" for key in case_c["gate_status"]}
    case_c["approval_records"] = [
        approval(base, decision["id"], role, "approved")
        for decision in base["decisions"]
        for role in decision["required_roles"]
    ]
    ok, message = run_validator(module, case_c)
    assert not ok and "gates remain open" in message, message
    print("PASS C: claimed approvals for all roles cannot bypass missing gate evidence.")

    case_d = copy.deepcopy(base)
    case_d["gate_status"]["G1-identity"] = "pass"
    ok, message = run_validator(module, case_d)
    assert not ok and "gate_status[G1-identity]" in message, message
    print("PASS D: a forged gate pass without acceptance is rejected.")

    case_e = copy.deepcopy(base)
    case_e["revision_hashes"]["decision_pack_sha256"] = "0" * 64
    ok, message = run_validator(module, case_e)
    assert not ok and "decision-pack hash is stale" in message, message
    print("PASS E: an unreviewed document baseline is rejected.")

    ok, output = run_validator(module, base)
    assert ok, output
    assert "34 role outcomes recorded" in output
    assert "Implementation scope approved: YES" in output
    assert "Candidate-bound gate evidence accepted: 0/" in output
    assert "Production release authorized: NO" in output
    print("PASS F: disclosed owner consolidation approves scope but no gates.")

    case_g = copy.deepcopy(base)
    case_g["consolidated_approval_records"][0]["decision_records"].append({
        "decision_id": "D-020-12",
        "roles": ["release-authority", "executive-sponsor", "security"],
        "outcome": "approved",
    })
    ok, message = run_validator(module, case_g)
    assert not ok and "D-020-12 cannot be consolidated" in message, message
    print("PASS G: consolidated approval cannot cover the release decision.")

    case_h = copy.deepcopy(base)
    case_h["governance_amendments"] = []
    ok, message = run_validator(module, case_h)
    assert not ok and "no amendment is recorded" in message, message
    print("PASS H: release waiver without a recorded amendment is rejected.")

    print("PASS: CHG-020 release guards hold.")


if __name__ == "__main__":
    main()
