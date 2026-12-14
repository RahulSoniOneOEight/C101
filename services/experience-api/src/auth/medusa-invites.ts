/**
 * Creates a Medusa/Mercur admin invite for an ops staff email.
 *
 * The invite token is returned to the caller so the superadmin can copy a set-password link when
 * Medusa email delivery is unavailable (staging). Production should use a dedicated service admin
 * account with the minimum role, never the shared bootstrap admin.
 */

export interface MedusaInvite {
  id: string;
  email: string;
  token: string;
  url: string;
  /** Pending invites for the same address that were revoked before this one was created. */
  replacedInviteIds?: string[];
}

export interface MedusaInviteSummary {
  id: string;
  accepted: boolean;
}

export interface MedusaAdminInvitesOptions {
  baseUrl: string;
  email: string;
  password: string;
  /** Public ops base, for example https://ops-staging.pinakaplay.cloud */
  adminBaseUrl: string;
  fetchImpl?: typeof fetch;
}

interface LoginResponse {
  token?: string;
}

interface InviteResponse {
  invite?: {
    id?: string;
    email?: string;
    token?: string;
  };
}

interface InviteListResponse {
  invites?: Array<{
    id?: string;
    email?: string;
    accepted?: boolean;
  }>;
  count?: number;
}

export class MedusaAdminInvites {
  private readonly baseUrl: string;
  private readonly email: string;
  private readonly password: string;
  private readonly adminBaseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private cachedToken: { value: string; expiresAt: number } | null = null;

  constructor(options: MedusaAdminInvitesOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.email = options.email;
    this.password = options.password;
    this.adminBaseUrl = options.adminBaseUrl.replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private tokenExpiry(token: string): number {
    try {
      const payload = JSON.parse(
        Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
      ) as { exp?: number };
      if (typeof payload.exp === "number") return payload.exp * 1000 - 30_000;
    } catch {
      // fall through
    }
    return Date.now() + 15 * 60 * 1000;
  }

  private async login(): Promise<string> {
    if (this.cachedToken && this.cachedToken.expiresAt > Date.now()) {
      return this.cachedToken.value;
    }
    const response = await this.fetchImpl(`${this.baseUrl}/auth/user/emailpass`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: this.email, password: this.password }),
    });
    if (!response.ok) {
      throw new Error(`Medusa admin login failed (${response.status}).`);
    }
    const body = (await response.json()) as LoginResponse;
    if (!body.token) throw new Error("Medusa admin login returned no token.");
    this.cachedToken = { value: body.token, expiresAt: this.tokenExpiry(body.token) };
    return body.token;
  }

  /** Sends an authenticated admin request, refreshing the cached token once on a 401. */
  private async authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
    let token = await this.login();
    const send = (bearer: string) =>
      this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          ...((init.headers as Record<string, string> | undefined) ?? {}),
          authorization: `Bearer ${bearer}`,
        },
      });
    let response = await send(token);
    if (response.status === 401) {
      this.cachedToken = null;
      token = await this.login();
      response = await send(token);
    }
    return response;
  }

  private async create(email: string): Promise<Response> {
    return this.authedFetch("/admin/invites", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email }),
    });
  }

  async createInvite(email: string): Promise<MedusaInvite> {
    const response = await this.create(email);
    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        `Medusa invite failed (${response.status}): ${text.replace(/\s+/g, " ").slice(0, 200)}`,
      );
    }
    let body: InviteResponse;
    try {
      body = JSON.parse(text) as InviteResponse;
    } catch {
      throw new Error("Medusa invite returned invalid JSON.");
    }
    const invite = body.invite;
    if (!invite?.id || !invite.token) {
      throw new Error("Medusa invite returned no token.");
    }
    return {
      id: invite.id,
      email: invite.email ?? email,
      token: invite.token,
      url: `${this.adminBaseUrl}/dashboard/invite?token=${encodeURIComponent(invite.token)}`,
    };
  }

  async revokeInvite(id: string): Promise<void> {
    const response = await this.authedFetch(`/admin/invites/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(
        `Medusa invite revoke failed (${response.status}): ${text.replace(/\s+/g, " ").slice(0, 200)}`,
      );
    }
  }

  /** Every invite Mercur holds for this address, across list pages. */
  async listInvitesForEmail(email: string): Promise<MedusaInviteSummary[]> {
    const target = email.trim().toLowerCase();
    const limit = 100;
    const found: MedusaInviteSummary[] = [];
    for (let offset = 0; offset < 10_000; offset += limit) {
      const response = await this.authedFetch(
        `/admin/invites?limit=${limit}&offset=${offset}`,
        { method: "GET" },
      );
      const text = await response.text();
      if (!response.ok) {
        throw new Error(
          `Medusa invite list failed (${response.status}): ${text.replace(/\s+/g, " ").slice(0, 200)}`,
        );
      }
      let body: InviteListResponse;
      try {
        body = JSON.parse(text) as InviteListResponse;
      } catch {
        throw new Error("Medusa invite list returned invalid JSON.");
      }
      const page = Array.isArray(body.invites) ? body.invites : [];
      for (const invite of page) {
        if (!invite?.id) continue;
        if (String(invite.email ?? "").trim().toLowerCase() !== target) continue;
        found.push({ id: invite.id, accepted: Boolean(invite.accepted) });
      }
      const count = typeof body.count === "number" ? body.count : null;
      if (page.length < limit || (count !== null && offset + page.length >= count)) break;
    }
    return found;
  }

  /**
   * Creates a fresh invite, replacing any invite Mercur still holds for the address that was
   * never accepted. Mercur rejects a second invite while one exists — including an expired
   * one — which used to leave the staff directory stuck on "Invite with email ... already
   * exists" with no way to send the person a new link.
   */
  async reissueInvite(email: string): Promise<MedusaInvite> {
    try {
      return await this.createInvite(email);
    } catch (error) {
      if (!/already exists/i.test((error as Error).message)) throw error;
    }
    const existing = await this.listInvitesForEmail(email);
    const pending = existing.filter((invite) => !invite.accepted);
    if (pending.length === 0) {
      throw new Error(
        existing.some((invite) => invite.accepted)
          ? `Medusa already has an accepted invite for ${email.trim()}; the Mercur account exists, so no new invite was created.`
          : `Medusa reports an existing invite for ${email.trim()}, but no pending invite could be found to replace. Check the invites in Medusa admin.`,
      );
    }
    for (const invite of pending) {
      await this.revokeInvite(invite.id);
    }
    try {
      return {
        ...(await this.createInvite(email)),
        replacedInviteIds: pending.map((invite) => invite.id),
      };
    } catch (error) {
      if (/already exists/i.test((error as Error).message)) {
        throw new Error(
          `Medusa still has an invite or account for ${email.trim()} after revoking ${pending.length} pending invite(s): ${(error as Error).message}`,
        );
      }
      throw error;
    }
  }
}
