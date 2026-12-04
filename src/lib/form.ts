// React resets uncontrolled forms after every action, even when the action returns an
// error. Actions send the submitted values back and forms use them as default values,
// so nothing the user typed is lost on a validation error.

export type FormValues = Record<string, string>;

export function formValues(fd: FormData): FormValues {
  const out: FormValues = {};
  for (const key of new Set(fd.keys())) {
    if (key.startsWith('$ACTION')) continue;
    const values = fd.getAll(key).filter((v): v is string => typeof v === 'string');
    if (values.length) out[key] = values.join(',');
  }
  return out;
}

export function formDefaults(values: FormValues | undefined) {
  return {
    text: (name: string, fallback: string | number | null | undefined): string | number =>
      values ? (values[name] ?? '') : (fallback ?? ''),
    checked: (name: string, fallback: boolean): boolean => (values ? values[name] === 'on' : fallback),
    has: (name: string, item: string | number, fallback: boolean): boolean =>
      values ? (values[name] ?? '').split(',').includes(String(item)) : fallback,
  };
}
