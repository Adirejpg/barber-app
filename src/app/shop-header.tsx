/** Branded header for customer pages: shop sign with a barber-pole stripe. */
export default function ShopHeader({ name, sub }: { name: string; sub?: string }) {
  return (
    <header className="hero">
      <div className="hero-text">
        <h1 className="hero-name">{name}</h1>
        {sub && <p className="hero-sub">{sub}</p>}
      </div>
      <svg className="hero-icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="6" cy="6" r="3" />
        <circle cx="6" cy="18" r="3" />
        <path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12" />
      </svg>
      <div className="hero-pole" aria-hidden="true" />
    </header>
  );
}
