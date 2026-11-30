import { createClient } from "@supabase/supabase-js";
import nodemailer from "nodemailer";

const PROJECT_NAME = "TAMS Pro - Travel Agency Management System";
const USERS_TABLE = "profiles";

const {
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  SMTP_HOST,
  SMTP_PORT,
  SMTP_USER,
  SMTP_PASS,
  NOTIFY_EMAIL,
} = process.env;

async function sendNotification({ ok, count, errorMessage }) {
  if (!SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASS || !NOTIFY_EMAIL) {
    console.warn("SMTP or NOTIFY_EMAIL environment variables are incomplete; skipping email notification.");
    return;
  }

  const port = Number(SMTP_PORT) || 587;
  const transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    secure: port === 465,
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS,
    },
  });

  const date = new Date().toISOString();
  const status = ok ? "OK" : "FAILED";
  const subject = ok
    ? `Supabase keep-alive: ${PROJECT_NAME} OK`
    : `⚠️ Supabase keep-alive: ${PROJECT_NAME} FAILED`;

  const detailsLine = ok
    ? `Total users (${USERS_TABLE}): ${count ?? 0}`
    : `Error: ${errorMessage}`;

  const text = [
    `Project: ${PROJECT_NAME}`,
    `Date: ${date}`,
    `Status: ${status}`,
    detailsLine,
  ].join("\n");

  await transporter.sendMail({
    from: SMTP_USER,
    to: NOTIFY_EMAIL,
    subject,
    text,
  });
}

async function main() {
  let ok = false;
  let count = null;
  let errorMessage = "";

  try {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
      throw new Error("Missing SUPABASE_URL or SUPABASE_ANON_KEY environment variables.");
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { count: rowCount, error } = await supabase
      .from(USERS_TABLE)
      .select("*", { count: "exact", head: true });

    if (error) {
      throw new Error(error.message || JSON.stringify(error));
    }

    ok = true;
    count = rowCount ?? 0;
    console.log(`[Keep-Alive] ${PROJECT_NAME} OK — ${USERS_TABLE} count: ${count}`);
  } catch (err) {
    ok = false;
    errorMessage = err instanceof Error ? err.message : String(err);
    console.error(`[Keep-Alive] ${PROJECT_NAME} FAILED — ${errorMessage}`);
  }

  try {
    await sendNotification({ ok, count, errorMessage });
  } catch (mailErr) {
    console.error("[Keep-Alive] Failed to send notification email:", mailErr);
    if (ok) {
      process.exit(1);
    }
  }

  if (!ok) {
    process.exit(1);
  }
}

main();

