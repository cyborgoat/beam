import { lazy, Suspense } from "react";

const ChoiceControls = lazy(() => import("./choiceControls"));

interface Choice {
  label: string;
  value: string;
}

export interface ChoiceProps {
  kind: "radio" | "combobox" | "tabs" | "segmented";
  label: string;
  value: string;
  options: Choice[];
  onChange: (value: string) => void;
}

export function Choices(props: ChoiceProps) {
  return <Suspense fallback={<span role="status">{props.label}</span>}>
    <ChoiceControls {...props} />
  </Suspense>;
}
