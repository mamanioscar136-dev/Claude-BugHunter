import { describe, expect, it } from "vitest";
import { X509Certificate } from "node:crypto";
import { connectionConfig } from "../../src/lib/db";
import { SUPABASE_ROOT_CA_2021 } from "../../src/lib/certs/supabase";

const POOLER = "postgresql://totora_app.ref:secreto@aws-1-us-west-2.pooler.supabase.com:6543/postgres";

describe("TLS de Postgres", () => {
  it("el certificado incluido es la raíz oficial de Supabase (huella SHA-256 fijada)", () => {
    const cert = new X509Certificate(SUPABASE_ROOT_CA_2021);
    expect(cert.subject).toContain("CN=Supabase Root 2021 CA");
    expect(cert.fingerprint256).toBe("80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA");
    expect(new Date(cert.validTo).getTime()).toBeGreaterThan(Date.now());
  });

  it("Supabase: TLS verificado contra su CA, nunca rejectUnauthorized=false", () => {
    const c = connectionConfig(POOLER, {});
    expect(c.ssl).toEqual({ ca: SUPABASE_ROOT_CA_2021, rejectUnauthorized: true });
    expect(c.connectionString).toBe(POOLER);
  });

  it("Supabase: quita sslmode de la URL para que pg no sustituya la configuración", () => {
    const c = connectionConfig(`${POOLER}?sslmode=require&application_name=totora`, {});
    expect(c.connectionString).not.toMatch(/sslmode/);
    expect(c.connectionString).toMatch(/application_name=totora/);
    expect(c.ssl?.rejectUnauthorized).toBe(true);
  });

  it("también aplica al host directo db.<ref>.supabase.co, pero no a dominios que solo lo imitan", () => {
    expect(connectionConfig("postgres://u:p@db.abc.supabase.co:5432/postgres", {}).ssl?.ca).toBe(SUPABASE_ROOT_CA_2021);
    expect(connectionConfig("postgres://u:p@supabase.co.evil.example:5432/db", {}).ssl).toBeUndefined();
  });

  it("PG_SSL_CA permite otra CA, siempre con verificación", () => {
    const c = connectionConfig("postgres://u:p@db.example.com:5432/app", { PG_SSL_CA: "-----BEGIN CERTIFICATE-----\nX\n-----END CERTIFICATE-----" });
    expect(c.ssl?.rejectUnauthorized).toBe(true);
    expect(c.ssl?.ca).toContain("BEGIN CERTIFICATE");
  });

  it("Postgres local sin TLS sigue funcionando como antes", () => {
    expect(connectionConfig("postgres://postgres:postgres@localhost:5432/totora_test", {})).toEqual({ connectionString: "postgres://postgres:postgres@localhost:5432/totora_test" });
  });
});
