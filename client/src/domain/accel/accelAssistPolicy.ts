/**
 * 1:1 port of Android AccelAssistPolicy.kt.
 */
export const AccelAssistPolicy = {
  shouldRegister(params: {
    assistEnabled: boolean;
    foreground: boolean;
    sessionActive: boolean;
    sessionFinished: boolean;
    sensorAvailable: boolean;
  }): boolean {
    return (
      params.assistEnabled &&
      params.foreground &&
      params.sessionActive &&
      !params.sessionFinished &&
      params.sensorAvailable
    );
  },

  canToggle(sessionRunning: boolean): boolean {
    return !sessionRunning;
  },
} as const;
