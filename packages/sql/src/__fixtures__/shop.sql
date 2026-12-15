-- 여러 기능을 함께 쓰는 예제: 복합 PK·식별/비식별·자기참조·복합 FK·인덱스·예약어·따옴표
CREATE TABLE member (
  member_id BIGINT NOT NULL AUTO_INCREMENT COMMENT '회원 ID',
  email VARCHAR(255) NOT NULL UNIQUE COMMENT 'it''s 로그인용',
  nickname VARCHAR(50) NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (member_id)
) COMMENT = '회원';

CREATE TABLE category (
  category_id INT NOT NULL,
  parent_id INT NULL,
  name VARCHAR(100) NOT NULL DEFAULT 'none',
  PRIMARY KEY (category_id),
  FOREIGN KEY (parent_id) REFERENCES category (category_id)
);

CREATE TABLE "order" (
  member_id BIGINT NOT NULL,
  order_no INT NOT NULL,
  total DECIMAL(12, 2) NOT NULL DEFAULT 0,
  PRIMARY KEY (member_id, order_no),
  FOREIGN KEY (member_id) REFERENCES member (member_id)
);

CREATE TABLE order_item (
  member_id BIGINT NOT NULL,
  order_no INT NOT NULL,
  seq INT NOT NULL,
  category_id INT NULL,
  qty INT NOT NULL,
  PRIMARY KEY (member_id, order_no, seq),
  CONSTRAINT fk_item_order FOREIGN KEY (member_id, order_no) REFERENCES "order" (member_id, order_no),
  FOREIGN KEY (category_id) REFERENCES category (category_id)
);

CREATE TABLE member_profile (
  member_id BIGINT NOT NULL PRIMARY KEY REFERENCES member,
  bio TEXT
);

CREATE INDEX ix_item_category ON order_item (category_id);
CREATE UNIQUE INDEX uq_category_name ON category (parent_id, name);
COMMENT ON COLUMN order_item.qty IS '수량';
