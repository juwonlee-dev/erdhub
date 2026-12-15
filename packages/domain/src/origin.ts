import type * as Y from 'yjs';

/** 히스토리에 남길 변경 설명. 문구는 formatChange가 만든다(언어 추가 시 포매터만 추가) */
export type ChangeMessage =
  | { action: 'entity.create' | 'entity.update' | 'entity.delete'; entity: string }
  | {
      action: 'column.create' | 'column.update' | 'column.delete' | 'column.move';
      entity: string;
      column: string;
    }
  | { action: 'column.pk.on' | 'column.pk.off'; entity: string; column: string }
  | {
      action: 'relation.create' | 'relation.update' | 'relation.delete';
      parent: string;
      child: string;
    }
  | { action: 'index.create' | 'index.update' | 'index.delete'; entity: string; index: string }
  | { action: 'domain.create' | 'domain.update' | 'domain.delete'; domain: string }
  | { action: 'memo.create' | 'memo.update' | 'memo.delete' }
  | { action: 'shape.create' | 'shape.update' | 'shape.delete'; shape: string }
  | { action: 'connector.create' | 'connector.update' | 'connector.delete' }
  | { action: 'items.move' | 'items.delete' | 'items.paste'; count: number }
  | { action: 'domain.import'; count: number }
  | { action: 'diagram.load' | 'diagram.restore' }
  | { action: 'diagram.import'; count: number }
  | { action: 'diagram.generate'; kind: string; count: number };

/**
 * 도메인 연산 트랜잭션의 origin.
 * Y.UndoManager에 `trackedOrigins: new Set([DomainOrigin])`를 주면 생성자로 매칭되어
 * 이 클라이언트가 실행한 도메인 연산만 Undo 대상이 된다(원격 변경은 provider origin).
 */
export class DomainOrigin {
  constructor(readonly message: ChangeMessage) {}
}

export function transact<T>(doc: Y.Doc, message: ChangeMessage, fn: () => T): T {
  let result!: T;
  doc.transact(() => {
    result = fn();
  }, new DomainOrigin(message));
  return result;
}

export function formatChange(m: ChangeMessage): string {
  switch (m.action) {
    case 'entity.create':
      return `엔티티 [${m.entity}] 생성`;
    case 'entity.update':
      return `엔티티 [${m.entity}] 수정`;
    case 'entity.delete':
      return `엔티티 [${m.entity}] 삭제`;
    case 'column.create':
      return `[${m.entity}]에 컬럼 [${m.column}] 추가`;
    case 'column.update':
      return `[${m.entity}]의 컬럼 [${m.column}] 수정`;
    case 'column.delete':
      return `[${m.entity}]의 컬럼 [${m.column}] 삭제`;
    case 'column.move':
      return `[${m.entity}]의 컬럼 [${m.column}] 순서 변경`;
    case 'column.pk.on':
      return `[${m.entity}]의 컬럼 [${m.column}]을 PK로 지정`;
    case 'column.pk.off':
      return `[${m.entity}]의 컬럼 [${m.column}]을 PK에서 해제`;
    case 'relation.create':
      return `관계 [${m.parent} → ${m.child}] 생성`;
    case 'relation.update':
      return `관계 [${m.parent} → ${m.child}] 수정`;
    case 'relation.delete':
      return `관계 [${m.parent} → ${m.child}] 삭제`;
    case 'index.create':
      return `[${m.entity}]에 인덱스 [${m.index}] 추가`;
    case 'index.update':
      return `[${m.entity}]의 인덱스 [${m.index}] 수정`;
    case 'index.delete':
      return `[${m.entity}]의 인덱스 [${m.index}] 삭제`;
    case 'domain.create':
      return `도메인 [${m.domain}] 생성`;
    case 'domain.update':
      return `도메인 [${m.domain}] 수정`;
    case 'domain.delete':
      return `도메인 [${m.domain}] 삭제`;
    case 'memo.create':
      return '메모 생성';
    case 'memo.update':
      return '메모 수정';
    case 'memo.delete':
      return '메모 삭제';
    case 'shape.create':
      return `도형 [${m.shape}] 생성`;
    case 'shape.update':
      return `도형 [${m.shape}] 수정`;
    case 'shape.delete':
      return `도형 [${m.shape}] 삭제`;
    case 'connector.create':
      return '연결선 생성';
    case 'connector.update':
      return '연결선 수정';
    case 'connector.delete':
      return '연결선 삭제';
    case 'items.move':
      return `항목 ${m.count}개 이동`;
    case 'items.delete':
      return `항목 ${m.count}개 삭제`;
    case 'items.paste':
      return `항목 ${m.count}개 붙여넣기`;
    case 'domain.import':
      return `도메인 ${m.count}개 가져오기`;
    case 'diagram.load':
      return `다이어그램 불러오기`;
    case 'diagram.restore':
      return '체크포인트로 되돌리기';
    case 'diagram.import':
      return `엔티티 ${m.count}개 가져오기`;
    case 'diagram.generate':
      return `${m.kind} 만들기(항목 ${m.count}개)`;
  }
}
