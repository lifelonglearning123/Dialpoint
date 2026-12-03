// Email a client every invoice they have already paid, using the same email
// the app now sends on each new invoice (src/lib/email/invoice-template.ts).
// For clients who were charged before invoice emails existed.
//
//   node scripts/billing/email-past-invoices.mjs "<client name or id>"          # list only
//   node scripts/billing/email-past-invoices.mjs "<client name or id>" --send   # email them
//   ... --to someone@example.com   send to this address instead of the billing email
//
// Without --send nothing is emailed: it prints what would go out. Reads
// DATABASE_URL, STRIPE_SECRET_KEY and CREDENTIALS_ENCRYPTION_KEY from .env.local.
import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { createDecipheriv } from "node:crypto";
import postgres from "postgres";
import Stripe from "stripe";
import { renderInvoiceEmail } from "../../src/lib/email/invoice-template.ts";

const args = process.argv.slice(2);
const send = args.includes("--send");
const toIdx = args.indexOf("--to");
const toOverride = toIdx >= 0 ? args[toIdx + 1] : null;
const who = args.filter((a, i) => !a.startsWith("--") && !(toIdx >= 0 && i === toIdx + 1))[0];
if (!who) {
  console.error('usage: node scripts/billing/email-past-invoices.mjs "<client name or id>" [--send] [--to email]');
  process.exit(1);
}
const { DATABASE_URL, STRIPE_SECRET_KEY, CREDENTIALS_ENCRYPTION_KEY } = process.env;
if (!DATABASE_URL || !STRIPE_SECRET_KEY || !CREDENTIALS_ENCRYPTION_KEY) {
  console.error("DATABASE_URL, STRIPE_SECRET_KEY and CREDENTIALS_ENCRYPTION_KEY must be set in .env.local");
  process.exit(1);
}

// Same format as src/lib/crypto/credentials.ts: v1:<iv>:<tag>:<ciphertext>, base64, AES-256-GCM.
function decrypt(stored) {
  const [prefix, iv, tag, ct] = stored.split(":");
  if (prefix !== "v1") throw new Error("Unrecognised credential ciphertext format");
  const d = createDecipheriv("aes-256-gcm", Buffer.from(CREDENTIALS_ENCRYPTION_KEY, "hex"), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
}

const sql = postgres(DATABASE_URL, { prepare: false, max: 1 });
try {
  const isUuid = /^[0-9a-f-]{36}$/i.test(who);
  const rows = await sql`
    select c.id, c.name, c.billing_email, a.name as brand_name, a.locale,
           a.ghl_api_key_enc, a.ghl_location_id, a.ghl_from_email,
           s.stripe_account_id, s.stripe_customer_id
    from public.clients c
    join public.agencies a on a.id = c.agency_id
    join tb.subscriptions s on s.client_id = c.id
    where ${isUuid ? sql`c.id = ${who}` : sql`c.name ilike ${"%" + who + "%"}`}`;
  if (rows.length !== 1) {
    console.error(rows.length ? `"${who}" matches ${rows.length} clients: ${rows.map((r) => r.name).join(", ")}. Be more specific.` : `No subscribed client matches "${who}".`);
    process.exit(1);
  }
  const c = rows[0];

  const stripe = new Stripe(STRIPE_SECRET_KEY);
  const invoices = [];
  for await (const inv of stripe.invoices.list({ customer: c.stripe_customer_id, status: "paid", limit: 100 }, { stripeAccount: c.stripe_account_id })) {
    if (inv.amount_paid > 0) invoices.push(inv);
  }
  invoices.sort((a, b) => a.created - b.created);

  const locale = c.locale || "en-GB";
  const money = (minor, cur) => new Intl.NumberFormat(locale, { style: "currency", currency: cur.toUpperCase() }).format(minor / 100);
  const day = (secs) => new Date(secs * 1000).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });

  const fallbackTo = invoices.find((i) => i.customer_email)?.customer_email ?? null;
  const to = toOverride ?? c.billing_email ?? fallbackTo;
  console.log(`${c.name}: ${invoices.length} paid invoice(s), recipient ${to ?? "(none)"}`);
  for (const inv of invoices) {
    console.log(`  ${inv.number ?? inv.id}  ${day(inv.status_transitions?.paid_at ?? inv.created)}  ${money(inv.amount_paid, inv.currency)}`);
  }
  if (!send) {
    console.log("\nNothing sent. Re-run with --send to email these.");
    process.exit(0);
  }
  if (!to) throw new Error("No recipient: the client has no billing email. Pass --to <email>.");
  if (!c.ghl_api_key_enc || !c.ghl_location_id || !c.ghl_from_email) throw new Error("CRM email is not configured for this agency.");

  const ghl = { key: decrypt(c.ghl_api_key_enc), location: c.ghl_location_id, from: c.ghl_from_email };
  const headers = { Authorization: `Bearer ${ghl.key}`, Version: "2021-07-28", Accept: "application/json", "Content-Type": "application/json" };
  const up = await fetch("https://services.leadconnectorhq.com/contacts/upsert", { method: "POST", headers, body: JSON.stringify({ locationId: ghl.location, email: to }) });
  if (!up.ok) throw new Error(`CRM upsertContact failed (${up.status}): ${await up.text()}`);
  const upData = await up.json();
  const contactId = upData.contact?.id ?? upData.id;
  if (!contactId) throw new Error("CRM upsertContact returned no contact id");

  for (const inv of invoices) {
    const { subject, html } = renderInvoiceEmail({
      brandName: c.brand_name,
      clientName: c.name,
      invoiceNumber: inv.number,
      amount: money(inv.amount_paid, inv.currency),
      paidOn: day(inv.status_transitions?.paid_at ?? inv.created),
      hostedUrl: inv.hosted_invoice_url ?? null,
      pdfUrl: inv.invoice_pdf ?? null,
    });
    const res = await fetch("https://services.leadconnectorhq.com/conversations/messages", {
      method: "POST",
      headers,
      body: JSON.stringify({ type: "Email", contactId, subject, html, emailFrom: ghl.from }),
    });
    if (!res.ok) throw new Error(`Sending ${inv.number ?? inv.id} failed (${res.status}): ${await res.text()}`);
    console.log(`  sent ${inv.number ?? inv.id} to ${to}`);
  }
} finally {
  await sql.end();
}
