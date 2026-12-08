export function parseUser(input: any): any {
  return input.user.profile.data;
}

export function getValue(record: Record<string, any>, key: string) {
  return record[key] as any;
}

// @ts-ignore
export const unsafeName: string = 123;
