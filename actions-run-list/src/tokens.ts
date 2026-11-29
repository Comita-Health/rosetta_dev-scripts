export const ACTIONS_RUN_LIST_TOKENS = {
  RunHandler: Symbol.for('RunHandler'),
  RunListService: Symbol.for('RunListService'),
  RunRepository: Symbol.for('RunRepository'),
  CloudFormationRepository: Symbol.for('CloudFormationRepository'),
  ProcessRepository: Symbol.for('ProcessRepository'),
  LiveUpdateRepository: Symbol.for('LiveUpdateRepository'),
  Clock: Symbol.for('Clock'),
  Config: Symbol.for('RunListConfig')
} as const;
