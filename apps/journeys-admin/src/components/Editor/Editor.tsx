import { ReactElement } from 'react'

import { AgentActivityContext } from './AgentActivityContext'
import { EditorContent, type EditorContentProps } from './EditorContent'

interface EditorProps extends EditorContentProps {
  agentActive?: boolean
}

/**
 * Editor initializes the journey provider and editor provider states which all
 * descendants are able to make use of via useJourney and useEditor
 * respectively.
 */
export function Editor({
  agentActive = false,
  ...props
}: EditorProps): ReactElement {
  return (
    <AgentActivityContext.Provider value={agentActive}>
      <EditorContent {...props} />
    </AgentActivityContext.Provider>
  )
}
