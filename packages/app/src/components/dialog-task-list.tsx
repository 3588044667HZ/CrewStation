import { Component } from "solid-js"
import { Dialog } from "@crewstation/ui/dialog"
import { useLanguage } from "@/context/language"
import { TaskListPanel } from "@/components/agent-teams-panels"

export const DialogTaskList: Component<{ sessionID: string }> = (props) => {
  const language = useLanguage()

  return (
    <Dialog title={language.t("dialog.teamTasks.title")} description={language.t("dialog.teamTasks.description")}>
      <div class="px-4 pb-3 max-h-[60vh] overflow-y-auto">
        <TaskListPanel sessionID={props.sessionID} />
      </div>
    </Dialog>
  )
}
