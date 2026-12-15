export interface Member {
  member_id: number; // PK / 회원 ID / BIGINT
  email: string; // it's 로그인용 / VARCHAR(255)
  nickname: string | null; // VARCHAR(50)
  created_at: Date | null; // DATETIME
}

export interface Category {
  category_id: number; // PK / INT
  parent_id: number | null; // FK / INT
  name: string; // VARCHAR(100)
}

export interface Order {
  member_id: number; // PK, FK / BIGINT
  order_no: number; // PK / INT
  total: number; // DECIMAL(12,2)
}

export interface OrderItem {
  member_id: number; // PK, FK / BIGINT
  order_no: number; // PK, FK / INT
  seq: number; // PK / INT
  category_id: number | null; // FK / INT
  qty: number; // 수량 / INT
}

export interface MemberProfile {
  member_id: number; // PK, FK / BIGINT
  bio: string | null; // TEXT
}
