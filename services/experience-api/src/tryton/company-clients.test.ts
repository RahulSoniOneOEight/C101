import { describe, expect, test } from "bun:test";

import type { Config } from "../config";
import {
  INDIA_COMPANY,
  TRADING_COMPANY,
  TrytonCompanies,
} from "./company-clients";

function config(overrides: Partial<Config> = {}): Config {
  return {
    trytonBaseUrl: "http://127.0.0.1:18001",
    trytonDatabase: "tryton_qc",
    trytonUsername: "admin",
    trytonPassword: "admin",
    trytonIndiaCompanyId: 1,
    trytonTradingCompanyId: 2,
    ...overrides,
  } as Config;
}

describe("tryton company clients", () => {
  test("uses one dedicated client per company when credentials are configured", () => {
    const companies = new TrytonCompanies(config({
      trytonIndiaUsername: "bazarbee.india",
      trytonIndiaPassword: "india-secret",
      trytonTradingUsername: "bazarbee.trading",
      trytonTradingPassword: "trading-secret",
    }));

    expect(companies.isolated).toBe(true);
    expect(companies.india).not.toBe(companies.trading);
    expect(companies.clientFor(INDIA_COMPANY)).toBe(companies.india);
    expect(companies.clientFor(TRADING_COMPANY)).toBe(companies.trading);
    expect(companies.clientFor("bazarbee trading")).toBe(companies.trading);
    expect(companies.clientFor(undefined)).toBe(companies.india);
    expect(companies.clientForId(1)).toBe(companies.india);
    expect(companies.clientForId(2)).toBe(companies.trading);
    expect(companies.erpFor(TRADING_COMPANY)).toBe(companies.erpFor(TRADING_COMPANY));
    expect(companies.erpFor(TRADING_COMPANY)).not.toBe(companies.erpFor(INDIA_COMPANY));
  });

  test("falls back to one shared client and reports isolation off", () => {
    const companies = new TrytonCompanies(config());

    expect(companies.isolated).toBe(false);
    expect(companies.trading).toBe(companies.india);
    expect(companies.clientFor(TRADING_COMPANY)).toBe(companies.india);
  });
});
