import { useCommand } from '@core/journeys/ui/CommandProvider'
import {
  SetEditorFocusAction,
  useEditor
} from '@core/journeys/ui/EditorProvider'

import {
  BlockFields,
  BlockFields_ButtonBlock_action,
  BlockFields_SignUpBlock_action,
  BlockFields_VideoBlock_action
} from '../../../../../__generated__/BlockFields'
import { useBlockActionChatUpdateMutation } from '../../../../libs/useBlockActionChatUpdateMutation'
import { useBlockActionDeleteMutation } from '../../../../libs/useBlockActionDeleteMutation'
import { useBlockActionEmailUpdateMutation } from '../../../../libs/useBlockActionEmailUpdateMutation'
import { useBlockActionLinkUpdateMutation } from '../../../../libs/useBlockActionLinkUpdateMutation'
import { useBlockActionNavigateToBlockUpdateMutation } from '../../../../libs/useBlockActionNavigateToBlockUpdateMutation'
import { useBlockActionPhoneUpdateMutation } from '../../../../libs/useBlockActionPhoneUpdateMutation'

export type Action =
  | BlockFields_ButtonBlock_action
  | BlockFields_SignUpBlock_action
  | BlockFields_VideoBlock_action
  | null

interface AddActionParameters {
  blockId: string
  blockTypename: BlockFields['__typename']
  action: Action
  undoAction: Action | undefined
  editorFocus?: Omit<SetEditorFocusAction, 'type'>
  undoEditorFocus?: Omit<SetEditorFocusAction, 'type'>
}

export function useActionCommand(): {
  addAction: (params: AddActionParameters) => void
} {
  const { add } = useCommand()
  const { dispatch } = useEditor()
  const [actionDelete] = useBlockActionDeleteMutation()
  const [actionLinkUpdate] = useBlockActionLinkUpdateMutation()
  const [actionEmailUpdate] = useBlockActionEmailUpdateMutation()
  const [actionPhoneUpdate] = useBlockActionPhoneUpdateMutation()
  const [actionNavigateToBlockUpdate] =
    useBlockActionNavigateToBlockUpdateMutation()
  const [actionChatUpdate] = useBlockActionChatUpdateMutation()

  return {
    addAction({
      blockId,
      blockTypename,
      action,
      undoAction,
      editorFocus,
      undoEditorFocus
    }: AddActionParameters) {
      add({
        parameters: {
          execute: {
            action,
            editorFocus
          },
          undo: {
            action: undoAction,
            editorFocus: undoEditorFocus ?? editorFocus
          }
        },
        execute(
          { action, editorFocus },
          actionContext?: Record<string, unknown>
        ) {
          const block = {
            id: blockId,
            __typename: blockTypename
          }
          if (editorFocus != null)
            dispatch({
              type: 'SetEditorFocusAction',
              ...editorFocus
            })
          switch (action?.__typename) {
            case 'LinkAction':
              void actionLinkUpdate(
                block,
                action.url,
                action.customizable,
                action.parentStepId,
                { context: actionContext }
              )
              break
            case 'EmailAction':
              void actionEmailUpdate(
                block,
                action.email,
                action.customizable,
                action.parentStepId,
                { context: actionContext }
              )
              break
            case 'ChatAction':
              void actionChatUpdate(
                block,
                action.chatUrl,
                action.customizable,
                action.parentStepId,
                { context: actionContext }
              )
              break
            case 'PhoneAction':
              void actionPhoneUpdate(
                block,
                action.phone,
                action.countryCode,
                action.contactAction,
                action.customizable,
                action.parentStepId,
                { context: actionContext }
              )
              break
            case 'NavigateToBlockAction':
              void actionNavigateToBlockUpdate(block, action.blockId, {
                context: actionContext
              })
              break
            default:
              void actionDelete(block, { context: actionContext })
              break
          }
        }
      })
    }
  }
}
