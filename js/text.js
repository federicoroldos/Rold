// Text without accents, for comparing what people and pages write.
export const noAccents = (t) => String(t ?? '').normalize('NFD').replace(/\p{M}/gu, '');
export const plain = (t) => noAccents(t).toLowerCase();
export const flat = (t) => plain(t).replace(/\s+/g, ' '); // and in one line
