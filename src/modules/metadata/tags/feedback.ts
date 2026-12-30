export function phrases(text: string) {
  return new Set(
    Array.from(
      text
        .normalize("NFKC")
        .toLowerCase()
        .matchAll(/(?=([\p{L}\p{N}]{3}))/gu),
      (m) => m[1],
    ),
  );
}

// Send only vocabulary labels associated with a similar corrected title.
export function feedback(examples, title: string) {
  const keys = phrases(title);
  const votes = new Map<string, number>();
  for (const e of examples) {
    const overlap = [...keys].filter((k) => e.keys.has(k)).length;
    if (overlap < 2 || overlap * 3 < Math.min(keys.size, e.keys.size)) continue;
    for (const label of e.keep) votes.set(label, (votes.get(label) || 0) + 1);
    for (const label of e.drop) votes.set(label, (votes.get(label) || 0) - 1);
  }
  return {
    prefer: [...votes]
      .filter(([, v]) => v > 0)
      .map(([l]) => l)
      .slice(0, 5),
    avoid: [...votes]
      .filter(([, v]) => v < 0)
      .map(([l]) => l)
      .slice(0, 5),
  };
}
