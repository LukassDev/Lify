const listeners = new Set<() => void>();
export const returnToHome = () => listeners.forEach((listener) => listener());
export function subscribeReturnToHome(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
