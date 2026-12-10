import Link from "next/link";

export default function NotFound() {
  return (
    <div className="card stack" style={{ marginTop: 24 }}>
      <h2>Check not found</h2>
      <p className="muted">That check doesn&apos;t exist. <Link href="/">Check a link</Link>.</p>
    </div>
  );
}
