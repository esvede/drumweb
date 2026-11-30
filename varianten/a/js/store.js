// localStorage met een eigen voorvoegsel; faalt stil (privevenster, geblokkeerd).
// Het voorvoegsel heet nog groovebox-a (de naam van voor Drumweb): wie al patronen heeft, houdt ze. Niet hernoemen.
const VOORVOEGSEL = 'groovebox-a.';

export function laad(sleutel, terugval = null) {
  try {
    const s = localStorage.getItem(VOORVOEGSEL + sleutel);
    return s === null ? terugval : JSON.parse(s);
  } catch (e) {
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
