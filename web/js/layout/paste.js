// Incolla dei sottotitoli copiati nella timeline (funzione pura).

/** Copia di copied con il primo blocco al secondo at. I blocchi non si sovrappongono: quelli già presenti cedono il posto
 *  (accorciati; tolti se ne resterebbe meno di min secondi). Uno nuovo in mezzo a un blocco lungo ne lascia la parte
 *  prima, senza ripetere la frase dopo. Oltre la fine del video si taglia.
 *  Ritorna {blocks: tutti in ordine di tempo, pasted: id nuovi, lost: quanti non ci stavano}. */
export function pasteBlocks(blocks, copied, at, duration, newId, min = 0.2) {
  const t0 = Math.min(...copied.map((c) => c.start));
  const fresh = [];
  for (const c of copied) {
    const start = at + c.start - t0, end = Math.min(duration, at + c.end - t0);
    if (end - start >= min - 1e-6) fresh.push({ ...c, id: newId(), start, end });
  }
  const kept = [];
  for (const b of blocks) {
    let { start, end } = b;
    for (const f of fresh) {
      if (f.end <= start || f.start >= end) continue;
      if (f.start - start >= min) end = f.start;
      else start = Math.min(end, f.end);
    }
    if (start === b.start && end === b.end) kept.push(b);
    else if (end - start >= min) kept.push({ ...b, start, end });
  }
  return { blocks: [...kept, ...fresh].sort((a, b) => a.start - b.start), pasted: fresh.map((f) => f.id), lost: copied.length - fresh.length };
}
