// The only place in the API that reads the time. Tests replace it with setClock().
let read = () => new Date();
export const now = (): Date => read();
export const setClock = (at: Date | string): void => { read = () => new Date(at); };
export const resetClock = (): void => { read = () => new Date(); };
