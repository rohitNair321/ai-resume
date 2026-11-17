export function asArray<T>(value: T[] | null | undefined): T[] {
  return Array.isArray(value) ? value : [];
}

export function asText(value: string | null | undefined): string {
  return typeof value === 'string' ? value : '';
}

