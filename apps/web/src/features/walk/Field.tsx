import type { Ref } from 'react';
import { Input, Label, Text, TextField } from 'react-aria-components';
import { cx, focusRing } from '../../ui/cx';

export interface FieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  placeholder?: string;
  inputMode?: 'text' | 'numeric' | 'decimal';
  autoComplete?: string;
  inputRef?: Ref<HTMLInputElement>;
  className?: string;
}

/**
 * Text input per DESIGN.md §6: `bg` fill, 1.5px `border-strong`, radius-md,
 * 52px high. Focus turns the border `primary` (plus the focus ring); an error
 * turns it `error` and puts the message below. The message is tied to the
 * input, so screen readers read it with the field.
 */
export function Field({
  label,
  value,
  onChange,
  error,
  placeholder,
  inputMode = 'text',
  autoComplete = 'off',
  inputRef,
  className,
}: FieldProps) {
  return (
    <TextField
      value={value}
      onChange={onChange}
      isInvalid={!!error}
      className={cx('flex flex-col gap-space-1', className)}
    >
      <Label className="font-body text-small font-semibold text-text-muted">{label}</Label>
      <Input
        ref={inputRef}
        placeholder={placeholder}
        inputMode={inputMode}
        autoComplete={autoComplete}
        autoCapitalize="characters"
        spellCheck={false}
        className={cx(
          'min-h-control w-full rounded-md bg-bg px-space-3 font-body text-body text-text',
          'border-[1.5px] border-border-strong placeholder:text-text-disabled',
          'hov:border-text-muted data-[focused]:border-primary',
          'data-[invalid]:border-error',
          focusRing,
        )}
      />
      {error && (
        <Text slot="errorMessage" className="font-body text-small text-error">
          {error}
        </Text>
      )}
    </TextField>
  );
}
