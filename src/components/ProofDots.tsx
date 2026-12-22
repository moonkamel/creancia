export function ProofDots({ dots }: { dots: number }) {
  return (
    <span className="dots" aria-label={`Preuves : ${dots} sur 4`} title={`Preuves : ${dots} sur 4`}>
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className={i < dots ? 'dot on' : 'dot'} />
      ))}
    </span>
  );
}
