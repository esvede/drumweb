// localStorage met een eigen voorvoegsel; faalt stil (privevenster, geblokkeerd).
// Het voorvoegsel heet nog groovebox-a (de naam van voor Drumweb): wie al patronen heeft, houdt ze. Niet hernoemen.
const VOORVOEGSEL = 'groovebox-a.';

// Leest een waarde. Is er wel iets bewaard maar niet te lezen (een kapot bestand), dan blijft het ruwe stuk bewaard onder <sleutel>.kapot,
// zodat het eerstvolgende bewaren het niet vernietigt.
export function laad(sleutel, terugval = null) {
  let s = null;
  try {
    s = localStorage.getItem(VOORVOEGSEL + sleutel);
    return s === null ? terugval : JSON.parse(s);
  } catch (e) {
    if (s !== null) {
      try { localStorage.setItem(`${VOORVOEGSEL}${sleutel}.kapot`, s); } catch (e2) { /* geen ruimte */ }
    }
    return terugval;
  }
}

export function bewaar(sleutel, waarde) {
  try {
    localStorage.setItem(VOORVOEGSEL + sleutel, JSON.stringify(waarde));
    return true;
  } catch (e) {
    return false;
  }
}

// Zet een ruw stuk veilig onder <sleutel>.kapot (voor data die wel te lezen is maar niet door de controle komt).
export function bewaarKapot(sleutel, waarde) {
  return bewaar(`${sleutel}.kapot`, waarde);
}
