import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { Button, Result } from "antd";
// Do not log private form state, tokens, evidence or serialized application errors.
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(_error: Error, _info: ErrorInfo) {}
  render() {
    return this.state.failed ? (
      <Result
        status="error"
        title="This screen could not be loaded"
        subTitle="Reload to restore your session. If a submission was in progress, check attendance history before creating another event."
        extra={
          <Button onClick={() => window.location.reload()}>
            Reload application
          </Button>
        }
      />
    ) : (
      this.props.children
    );
  }
}
