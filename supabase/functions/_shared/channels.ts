export function normalizeCitySlug(city: string | null | undefined): string {
  const normalized = (city ?? '').trim().toLowerCase();
  return normalized || 'national';
}

export function sosOperatorChannel(city: string | null | undefined): string {
  return `sos:operator:${normalizeCitySlug(city)}`;
}

export function bloodCityChannel(city: string | null | undefined): string {
  return `chat:blood:city:${normalizeCitySlug(city)}`;
}
