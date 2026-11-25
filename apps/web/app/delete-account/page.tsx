import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Delete your account",
  description:
    "How to request deletion of your BazarBee account and what happens to your data.",
  alternates: { canonical: "/delete-account" },
  robots: { index: true, follow: true },
};

export default function DeleteAccountPage() {
  return (
    <article className="policy-page">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/">Home</Link>
        <span aria-hidden="true">/</span>
        <Link href="/policies">Policies</Link>
        <span aria-hidden="true">/</span>
        <span className="breadcrumb-current">Delete your account</span>
      </nav>

      <header className="policy-head">
        <span className="eyebrow">BazarBee account</span>
        <h1>Delete your BazarBee account</h1>
        <p className="policy-description">
          You can ask us to delete your BazarBee account and the personal data
          linked to it. This page explains how, what is removed, and what we must
          keep for legal reasons.
        </p>
        <p className="policy-updated">Effective from: 23 November 2026</p>
      </header>

      <div className="policy-body">
        <h2>1. How to request deletion</h2>
        <p>
          Email <a href="mailto:support@gobazarbee.com?subject=Delete%20my%20account">support@gobazarbee.com</a>{" "}
          from the email address registered on your BazarBee account, with the
          subject line <strong>Delete my account</strong>.
        </p>
        <p>Please include:</p>
        <ul>
          <li>the email address or phone number on the account;</li>
          <li>your name as it appears on your orders (optional);</li>
          <li>whether you want the whole account deleted or only specific data.</li>
        </ul>
        <p>
          We reply to confirm the request and may ask one verification question to
          make sure the account belongs to you. We do not ask for your password.
        </p>

        <h2>2. What we delete</h2>
        <p>Within <strong>30 days</strong> of verifying your request we delete or anonymise:</p>
        <ul>
          <li>your account profile, email address and phone number;</li>
          <li>saved delivery addresses and pincode preferences;</li>
          <li>wishlist and saved-for-later items;</li>
          <li>push notification tokens and marketing preferences;</li>
          <li>support conversations that are no longer needed.</li>
        </ul>

        <h2>3. What we keep, and why</h2>
        <p>
          Some records must be retained even after the account is deleted:
        </p>
        <ul>
          <li>
            <strong>Orders, invoices and payment records</strong> — required for
            tax, accounting and warranty purposes, typically up to 8 years.
          </li>
          <li>
            <strong>Fraud-prevention and security logs</strong> — kept only as long
            as needed to protect the platform.
          </li>
          <li>
            <strong>Records needed to resolve a dispute or legal claim.</strong>
          </li>
        </ul>
        <p>
          These records are not used for marketing, and access is limited to the
          people who need them.
        </p>

        <h2>4. What happens to your orders</h2>
        <p>
          Deleting your account does not cancel orders that are already in
          progress. Those orders are completed and delivered under the details you
          provided. Once the account is deleted you will not be able to sign in or
          view order history on the Platform.
        </p>

        <h2>5. Other choices</h2>
        <p>
          You do not have to delete the whole account. You can ask us to correct
          inaccurate data, erase specific data that is not required by law, or
          withdraw consent for marketing while keeping your account. Write to the
          same address with what you want changed.
        </p>

        <h2>6. Contact and grievance</h2>
        <p>
          <strong>Grievance Officer:</strong> Nihar Jain
          <br />
          Email: <a href="mailto:support@gobazarbee.com">support@gobazarbee.com</a>
          <br />
          Phone: 094141 03677
        </p>
        <p>
          We acknowledge within <strong>48 hours</strong> and aim to resolve within{" "}
          <strong>30 days</strong>. If you are not satisfied, you may approach the{" "}
          <strong>Data Protection Board of India</strong>.
        </p>

        <p>
          For the full description of how we handle personal data, see our{" "}
          <Link href="/privacy">Privacy Policy</Link>.
        </p>
      </div>
    </article>
  );
}
