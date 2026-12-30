// The one way of writing a form. A part asks for its form with useAppForm and builds it from the
// fields here. TanStack Form keeps the values and says what is wrong with them. ui-sdk's parts give
// each control its name, and read what is wrong with it to those who cannot see it.
import * as stylex from '@stylexjs/stylex';
import { createFormHook, createFormHookContexts } from '@tanstack/react-form';
import { Field, FieldError, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Textarea } from '@ui-sdk/react/textarea';
import type { ReactNode, Ref } from 'react';
import { color, control, font } from '../theme/tokens.stylex.ts';
import { Button } from './button.tsx';
import { Segmented, type Choice } from './segmented.tsx';

const { fieldContext, formContext, useFieldContext, useFormContext } = createFormHookContexts();

/** What is wrong with a field, once the person has been at it: the first thing its checks said. */
function useProblem(): string | undefined {
  const { meta } = useFieldContext<unknown>().state;
  const [first] = meta.errors;
  return meta.isTouched && first !== undefined && first !== null ? String(first) : undefined;
}

interface TextFieldProps {
  label: string;
  placeholder?: string;
  /** What is typed is code or a pattern: set in the code font. */
  code?: boolean;
  /** Small, with its label beside it, in a line of text: the name a reader signs with. */
  inline?: boolean;
}

function TextField({ label, placeholder, code, inline }: TextFieldProps) {
  const field = useFieldContext<string>();
  const problem = useProblem();
  return (
    <Field name={field.name} invalid={problem ? true : undefined} {...stylex.props(styles.field, inline ? styles.beside : styles.wide)}>
      <FieldLabel {...stylex.props(styles.label, inline && styles.besideLabel)}>{label}</FieldLabel>
      <Input
        value={field.state.value}
        onValueChange={(next) => field.handleChange(next)}
        onBlur={field.handleBlur}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        {...stylex.props(styles.input, code && styles.code, inline && styles.small)}
      />
      {problem ? (
        <FieldError match {...stylex.props(styles.problem)}>
          {problem}
        </FieldError>
      ) : null}
    </Field>
  );
}

interface TextAreaFieldProps {
  label: string;
  /** The label is for those who cannot see the field, not shown: a comment under its line. */
  quiet?: boolean;
  placeholder?: string;
  rows?: number;
  /** The field itself, for a part that puts the focus in it. */
  inputRef?: Ref<HTMLTextAreaElement>;
}

/** Several lines of text: a comment. Enter starts a new line. */
function TextAreaField({ label, quiet, placeholder, rows = 3, inputRef }: TextAreaFieldProps) {
  const field = useFieldContext<string>();
  const problem = useProblem();
  return (
    <Field name={field.name} invalid={problem ? true : undefined} {...stylex.props(styles.field)}>
      <FieldLabel {...stylex.props(styles.label, quiet && styles.quiet)}>{label}</FieldLabel>
      <Textarea
        ref={inputRef}
        value={field.state.value}
        onValueChange={(next) => field.handleChange(next)}
        onBlur={field.handleBlur}
        placeholder={placeholder}
        rows={rows}
        {...stylex.props(styles.input, styles.area)}
      />
      {problem ? (
        <FieldError match {...stylex.props(styles.problem)}>
          {problem}
        </FieldError>
      ) : null}
    </Field>
  );
}

interface ChoiceFieldProps<T extends string> {
  label: string;
  choices: ReadonlyArray<Choice<T>>;
}

function ChoiceField<T extends string>({ label, choices }: ChoiceFieldProps<T>) {
  const field = useFieldContext<T>();
  return (
    <Field name={field.name} {...stylex.props(styles.field)}>
      <FieldLabel {...stylex.props(styles.label)}>{label}</FieldLabel>
      <Segmented value={field.state.value} onChange={(next) => field.handleChange(next)} choices={choices} wraps />
    </Field>
  );
}

/** `label`: its name, when what it shows is not enough to tell it from another like it. */
function Submit({ children, label }: { children: ReactNode; label?: string }) {
  const form = useFormContext();
  return (
    <form.Subscribe selector={(state) => state.isSubmitting}>
      {(submitting) => (
        <Button type="submit" look="primary" disabled={submitting} aria-label={label}>
          {children}
        </Button>
      )}
    </form.Subscribe>
  );
}

export const { useAppForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { TextField, TextAreaField, ChoiceField },
  formComponents: { Submit },
});

const styles = stylex.create({
  field: {
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
    minWidth: 0,
  },
  wide: { flexGrow: 1, flexShrink: 1, flexBasis: 240 },
  beside: { flexDirection: 'row', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' },
  besideLabel: { fontSize: 'inherit' },
  small: { width: '16ch', height: control.smallHeight, paddingInline: `calc(${control.padding} - 4px)`, borderRadius: `calc(${control.radius} - 1px)`, backgroundColor: color.surface0 },
  label: {
    fontSize: font.small,
    color: { default: color.textMuted, '[data-invalid]': color.bad },
  },
  input: {
    height: control.height,
    paddingInline: `calc(${control.padding} - 2px)`,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: { default: color.lineStrong, '[data-invalid]': color.bad },
    borderRadius: control.radius,
    backgroundColor: color.surface1,
    color: color.text,
    outlineStyle: 'solid',
    outlineColor: color.accentText,
    outlineOffset: 1,
    outlineWidth: { default: 0, ':focus-visible': 2 },
  },
  area: {
    display: 'block',
    width: '100%',
    height: 'auto',
    minHeight: 60,
    paddingBlock: 5,
    resize: 'vertical',
  },
  // Read to a screen reader, and not shown.
  quiet: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
    clipPath: 'inset(50%)',
    whiteSpace: 'nowrap',
  },
  code: { fontFamily: font.mono, fontSize: font.codeSize },
  problem: { fontSize: font.small, color: color.bad },
});
