type ModulePlaceholderProps = {
  name: string;
  description: string;
};

export default function ModulePlaceholder({
  name,
  description,
}: ModulePlaceholderProps) {
  return (
    <section className="module-card">
      <p className="eyebrow">Module en cours</p>
      <h1>{name}</h1>
      <p>{description}</p>
      <span className="status-badge">Bientôt disponible</span>
    </section>
  );
}
