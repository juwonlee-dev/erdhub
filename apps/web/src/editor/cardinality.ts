import type { Cardinality } from '@erdhub/domain';

/** 숫자 단축키 */
export const CARDINALITY_KEYS: Record<string, Cardinality> = {
  '1': 'ZERO_OR_ONE_OR_MANY',
  '2': 'ZERO_OR_MANY',
  '3': 'ZERO_OR_ONE',
  '4': 'ONE_OR_MANY',
  '5': 'ONLY_ONE',
  '6': 'MANY',
  '7': 'ONE',
};

export const CARDINALITY_LABEL: Record<Cardinality, string> = {
  ZERO_OR_ONE_OR_MANY: '0 또는 1 또는 N',
  ZERO_OR_MANY: '0 또는 N',
  ZERO_OR_ONE: '0 또는 1',
  ONE_OR_MANY: '1 또는 N',
  ONLY_ONE: '정확히 1',
  MANY: 'N',
  ONE: '1',
};
