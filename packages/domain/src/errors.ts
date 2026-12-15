export type DomainErrorCode =
  | 'NOT_FOUND'
  | 'DUPLICATE_PNAME'
  | 'EMPTY_PNAME'
  | 'DUPLICATE_DOMAIN'
  | 'PARENT_HAS_NO_PK'
  | 'IDENTIFYING_CYCLE'
  | 'FK_COLUMN_PK'
  | 'PK_NOT_NULLABLE'
  | 'EMPTY_INDEX'
  | 'INVALID_SNAPSHOT'
  | 'INVALID_CONNECTOR'
  | 'INVALID_INPUT';

/** 도메인 규칙 위반. UI·Import·MCP가 code로 분기하고 message를 사용자에게 보여 준다 */
export class DomainError extends Error {
  constructor(
    readonly code: DomainErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}
