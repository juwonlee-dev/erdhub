DROP TABLE IF EXISTS "member_profile";
DROP TABLE IF EXISTS "order_item";
DROP TABLE IF EXISTS "order";
DROP TABLE IF EXISTS "category";
DROP TABLE IF EXISTS "member";

/* 회원 */
CREATE TABLE "member" (
	"member_id"	INTEGER	PRIMARY KEY AUTOINCREMENT /* 회원 ID */,
	"email"	VARCHAR(255)	NOT NULL	UNIQUE /* it's 로그인용 */,
	"nickname"	VARCHAR(50),
	"created_at"	DATETIME	DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "category" (
	"category_id"	INT	NOT NULL,
	"parent_id"	INT,
	"name"	VARCHAR(100)	NOT NULL	DEFAULT 'none',
	CONSTRAINT "PK_CATEGORY" PRIMARY KEY ("category_id"),
	CONSTRAINT "FK_category_TO_category_1" FOREIGN KEY ("parent_id") REFERENCES "category" ("category_id")
);
CREATE UNIQUE INDEX "uq_category_name" ON "category" ("parent_id", "name");

CREATE TABLE "order" (
	"member_id"	BIGINT	NOT NULL,
	"order_no"	INT	NOT NULL,
	"total"	DECIMAL(12,2)	NOT NULL	DEFAULT 0,
	CONSTRAINT "PK_ORDER" PRIMARY KEY ("member_id", "order_no"),
	CONSTRAINT "FK_member_TO_order_1" FOREIGN KEY ("member_id") REFERENCES "member" ("member_id")
);

CREATE TABLE "order_item" (
	"member_id"	BIGINT	NOT NULL,
	"order_no"	INT	NOT NULL,
	"seq"	INT	NOT NULL,
	"category_id"	INT,
	"qty"	INT	NOT NULL /* 수량 */,
	CONSTRAINT "PK_ORDER_ITEM" PRIMARY KEY ("member_id", "order_no", "seq"),
	CONSTRAINT "FK_order_TO_order_item_1" FOREIGN KEY ("member_id", "order_no") REFERENCES "order" ("member_id", "order_no"),
	CONSTRAINT "FK_category_TO_order_item_1" FOREIGN KEY ("category_id") REFERENCES "category" ("category_id")
);
CREATE INDEX "ix_item_category" ON "order_item" ("category_id");

CREATE TABLE "member_profile" (
	"member_id"	BIGINT	NOT NULL,
	"bio"	TEXT,
	CONSTRAINT "PK_MEMBER_PROFILE" PRIMARY KEY ("member_id"),
	CONSTRAINT "FK_member_TO_member_profile_1" FOREIGN KEY ("member_id") REFERENCES "member" ("member_id")
);
