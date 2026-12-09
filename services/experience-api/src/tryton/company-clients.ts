import type { Config } from "../config.js";
import { TrytonClient } from "./client.js";
import { TrytonErp } from "./erp.js";

export const INDIA_COMPANY = "BazarBee India";
export const TRADING_COMPANY = "BazarBee Trading";

function credentials(
  username: string | undefined,
  password: string | undefined,
): { username: string; password: string } | undefined {
  const user = username?.trim();
  return user && password ? { username: user, password } : undefined;
}

/**
 * One Tryton client (and therefore one company context) per company.
 *
 * Tryton caches the evaluated `company in companies` rule by model and group
 * set, so a single admin login that switches companies can read the wrong
 * company's rows. Each company gets a dedicated service user with a different
 * group set and a single-company scope; the rule cache is then keyed separately
 * and never flips. When Trading credentials are absent (local development), both
 * ERPs share the primary client and isolation is explicitly reported as off.
 */
export class TrytonCompanies {
  readonly india: TrytonClient;
  readonly trading: TrytonClient;
  readonly isolated: boolean;
  private readonly indiaErp: TrytonErp;
  private readonly tradingErp: TrytonErp;

  constructor(private readonly config: Config) {
    const india = credentials(config.trytonIndiaUsername, config.trytonIndiaPassword);
    const trading = credentials(config.trytonTradingUsername, config.trytonTradingPassword);

    this.india = new TrytonClient(config, india);
    this.isolated = Boolean(india && trading);
    this.trading = trading ? new TrytonClient(config, trading) : this.india;

    this.indiaErp = new TrytonErp(
      this.india,
      india?.username ?? config.trytonUsername,
      INDIA_COMPANY,
    );
    this.tradingErp = new TrytonErp(
      this.trading,
      trading?.username ?? config.trytonUsername,
      TRADING_COMPANY,
    );
  }

  private isTrading(companyName?: string | null): boolean {
    return companyName?.trim().toLowerCase() === TRADING_COMPANY.toLowerCase();
  }

  clientFor(companyName?: string | null): TrytonClient {
    return this.isTrading(companyName) ? this.trading : this.india;
  }

  erpFor(companyName?: string | null): TrytonErp {
    return this.isTrading(companyName) ? this.tradingErp : this.indiaErp;
  }

  clientForId(companyId: number): TrytonClient {
    return companyId === this.config.trytonTradingCompanyId
      ? this.trading
      : this.india;
  }

  erpForId(companyId: number): TrytonErp {
    return companyId === this.config.trytonTradingCompanyId
      ? this.tradingErp
      : this.indiaErp;
  }
}
