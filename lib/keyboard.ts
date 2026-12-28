/** Tugma kabi harakatni boshlaydigan klavishlar: Enter va Space. */
export function isActivationKey(key: string): boolean {
  return key === 'Enter' || key === ' ' || key === 'Spacebar';
}
