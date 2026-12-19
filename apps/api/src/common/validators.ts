import { registerDecorator, ValidationOptions } from 'class-validator';

/** Accepts a finite number or a numeric string ("12.50"); money/quantities are parsed with Decimal later. */
export function IsDecimalLike(opts?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isDecimalLike', target: object.constructor, propertyName, options: { message: `${propertyName} must be a number`, ...opts },
      validator: {
        validate: (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())),
      },
    });
}
