DROP TABLE IF EXISTS `member_profile`;
DROP TABLE IF EXISTS `order_item`;
DROP TABLE IF EXISTS `order`;
DROP TABLE IF EXISTS `category`;
DROP TABLE IF EXISTS `member`;

CREATE TABLE `member` (
	`member_id`	BIGINT	NOT NULL	AUTO_INCREMENT	COMMENT '회원 ID',
	`email`	VARCHAR(255)	NOT NULL	UNIQUE	COMMENT 'it''s 로그인용',
	`nickname`	VARCHAR(50)	NULL,
	`created_at`	DATETIME	NULL	DEFAULT CURRENT_TIMESTAMP,
	CONSTRAINT `PK_MEMBER` PRIMARY KEY (`member_id`)
) COMMENT = '회원';

CREATE TABLE `category` (
	`category_id`	INT	NOT NULL,
	`parent_id`	INT	NULL,
	`name`	VARCHAR(100)	NOT NULL	DEFAULT 'none',
	CONSTRAINT `PK_CATEGORY` PRIMARY KEY (`category_id`)
);
CREATE UNIQUE INDEX `uq_category_name` ON `category` (`parent_id`, `name`);

CREATE TABLE `order` (
	`member_id`	BIGINT	NOT NULL,
	`order_no`	INT	NOT NULL,
	`total`	DECIMAL(12,2)	NOT NULL	DEFAULT 0,
	CONSTRAINT `PK_ORDER` PRIMARY KEY (`member_id`, `order_no`)
);

CREATE TABLE `order_item` (
	`member_id`	BIGINT	NOT NULL,
	`order_no`	INT	NOT NULL,
	`seq`	INT	NOT NULL,
	`category_id`	INT	NULL,
	`qty`	INT	NOT NULL	COMMENT '수량',
	CONSTRAINT `PK_ORDER_ITEM` PRIMARY KEY (`member_id`, `order_no`, `seq`)
);
CREATE INDEX `ix_item_category` ON `order_item` (`category_id`);

CREATE TABLE `member_profile` (
	`member_id`	BIGINT	NOT NULL,
	`bio`	TEXT	NULL,
	CONSTRAINT `PK_MEMBER_PROFILE` PRIMARY KEY (`member_id`)
);

ALTER TABLE `category` ADD CONSTRAINT `FK_category_TO_category_1` FOREIGN KEY (
	`parent_id`
)
REFERENCES `category` (
	`category_id`
);

ALTER TABLE `order` ADD CONSTRAINT `FK_member_TO_order_1` FOREIGN KEY (
	`member_id`
)
REFERENCES `member` (
	`member_id`
);

ALTER TABLE `order_item` ADD CONSTRAINT `FK_order_TO_order_item_1` FOREIGN KEY (
	`member_id`,
	`order_no`
)
REFERENCES `order` (
	`member_id`,
	`order_no`
);

ALTER TABLE `order_item` ADD CONSTRAINT `FK_category_TO_order_item_1` FOREIGN KEY (
	`category_id`
)
REFERENCES `category` (
	`category_id`
);

ALTER TABLE `member_profile` ADD CONSTRAINT `FK_member_TO_member_profile_1` FOREIGN KEY (
	`member_id`
)
REFERENCES `member` (
	`member_id`
);
