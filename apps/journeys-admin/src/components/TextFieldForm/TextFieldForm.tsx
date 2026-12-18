import InputAdornment from '@mui/material/InputAdornment'
import TextField, { TextFieldProps } from '@mui/material/TextField'
import { Form, Formik } from 'formik'
import {
  ClipboardEvent,
  ComponentProps,
  ReactElement,
  ReactNode,
  useImperativeHandle,
  useRef
} from 'react'

import { useEditorSnapshotGeneration } from '../../libs/useAdminJourneyQuery/editorSnapshot'

type FieldProps = Pick<
  TextFieldProps,
  | 'label'
  | 'placeholder'
  | 'focused'
  | 'disabled'
  | 'helperText'
  | 'hiddenLabel'
  | 'sx'
  | 'type'
  | 'size'
  | 'onFocus'
  | 'slotProps'
  | 'variant'
>

interface TextFieldFormProps extends FieldProps {
  id: string
  initialValue?: string
  validationSchema?: ComponentProps<typeof Formik>['validationSchema']
  onSubmit: (value?: string) => void
  onPaste?: (e: ClipboardEvent) => void
  startIcon?: ReactNode
  endIcon?: ReactNode
  ref?: React.RefObject<TextFieldFormRef | null>
}

export interface TextFieldFormRef {
  focus: () => void
  validate: () => void
}

interface ValidationSchema {
  tests: Array<{ name: string; params: unknown }>
}

export function TextFieldForm({
  id,
  initialValue,
  validationSchema,
  onSubmit,
  onPaste,
  startIcon,
  endIcon,
  helperText,
  ref,
  slotProps,
  ...muiFieldProps
}: TextFieldFormProps): ReactElement {
  const snapshotGeneration = useEditorSnapshotGeneration()
  // Only take over the `input` slot when there is an adornment to inject —
  // otherwise the caller's `slotProps.input` (which may be a callback, and so
  // cannot be spread) is passed through untouched.
  const hasAdornment = startIcon != null || endIcon != null
  const inputSlotProps =
    typeof slotProps?.input === 'object' ? slotProps.input : undefined
  const textFieldRef = useRef<HTMLInputElement>(null)
  const formikRef = useRef<any>(null)
  const submissionRef = useRef(0)

  useImperativeHandle(ref, () => ({
    focus: () => textFieldRef.current?.focus(),
    validate: () => {
      if (formikRef.current) {
        formikRef.current.handleSubmit()
      }
    }
  }))

  const isRequired =
    validationSchema != null
      ? Boolean(
          (
            validationSchema.fields[id].describe() as ValidationSchema
          ).tests.find((test) => test.name === 'required')
        )
      : false

  return (
    <Formik
      // Fix issue 3: https://github.com/jaredpalmer/formik/issues/811#issuecomment-1378298565
      key={`field-${id}-${initialValue ?? ''}-${snapshotGeneration}`}
      initialValues={{
        [id]: initialValue
      }}
      validationSchema={validationSchema}
      onSubmit={async (values, { setStatus }): Promise<void> => {
        const submission = ++submissionRef.current
        await onSubmit(values[id])
        // The parent may keep the same initial value after a successful save.
        if (submission === submissionRef.current) setStatus(values)
      }}
      enableReinitialize
    >
      {({
        values,
        errors,
        handleChange,
        handleBlur,
        setFieldValue,
        handleSubmit,
        ...formikProps
      }) => {
        // Store formik instance in ref for external access
        formikRef.current = { handleSubmit, ...formikProps }
        const savedValue =
          formikProps.status != null ? formikProps.status[id] : initialValue

        return (
          <Form
            style={{ width: '100%' }}
            data-editor-dirty={values[id] !== savedValue}
          >
            <TextField
              {...muiFieldProps}
              id={id}
              fullWidth
              name={id}
              inputRef={textFieldRef}
              variant={muiFieldProps.variant ?? 'filled'}
              value={values[id]}
              error={Boolean(errors[id])}
              helperText={errors[id] != null ? errors[id] : helperText}
              onPaste={onPaste}
              onBlur={async (e) => {
                handleBlur(e)
                if (errors[id] == null) {
                  handleSubmit()
                } else if (values[id] === '' && initialValue) {
                  // Revert to initial value if field is empty and has an initial value
                  void setFieldValue(id, initialValue)
                }
              }}
              onChange={(e) => {
                handleChange(e)
              }}
              data-testid="JourneysAdminTextFieldForm"
              slotProps={{
                ...slotProps,
                ...(hasAdornment && {
                  input: {
                    ...inputSlotProps,
                    startAdornment: startIcon ? (
                      <InputAdornment
                        data-testid="startAdornment"
                        position="start"
                      >
                        {startIcon}
                      </InputAdornment>
                    ) : (
                      inputSlotProps?.startAdornment
                    ),
                    endAdornment: endIcon ? (
                      <InputAdornment data-testid="endAdornment" position="end">
                        {endIcon}
                      </InputAdornment>
                    ) : (
                      inputSlotProps?.endAdornment
                    )
                  }
                })
              }}
            />
          </Form>
        )
      }}
    </Formik>
  )
}
