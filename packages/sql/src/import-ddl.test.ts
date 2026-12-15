import { describe, expect, it } from 'vitest';
import { importDdl } from './import-ddl.js';
import { fixture, shape } from './test-helpers.js';

describe('importDdl — 여러 테이블이 든 DDL', () => {
  const { data, warnings } = importDdl(fixture('import-input.sql'));
  const s = shape(data);
  const users = s.entities.find((e) => e.pName === 'users')!;

  it('AUTO_INCREMENT·UNIQUE·테이블 코멘트·인덱스를 보존', () => {
    expect(warnings).toEqual([]);
    expect(users.comment).toBe('사용자');
    expect(users.columns).toEqual([
      expect.objectContaining({
        pName: 'id',
        type: 'BIGINT',
        pk: true,
        autoIncrement: true,
        comment: '사용자 ID',
      }),
      expect.objectContaining({ pName: 'email', nullable: false, unique: true, comment: '이메일' }),
      expect.objectContaining({
        pName: 'created_at',
        type: 'DATETIME',
        nullable: true,
        default: 'CURRENT_TIMESTAMP',
      }),
    ]);
    expect(s.entities.find((e) => e.pName === 'posts')!.indexes).toEqual([
      { name: 'idx_posts_user', unique: false, columns: ['user_id'] },
    ]);
  });

  it('복합 PK 순서를 입력 그대로 유지', () => {
    const tags = s.entities.find((e) => e.pName === 'post_tags')!;
    expect(tags.columns.map((c) => c.pName)).toEqual(['post_id', 'tag']);
  });

  it('FK가 PK에 포함되면 식별, 아니면 비식별. 카디널리티는 유일성으로 추정', () => {
    expect(s.relations).toEqual([
      {
        parent: 'posts',
        child: 'post_tags',
        identifying: true,
        cardinality: 'ZERO_OR_MANY',
        columns: ['id→post_id'],
      },
      {
        parent: 'users',
        child: 'posts',
        identifying: false,
        cardinality: 'ZERO_OR_MANY',
        columns: ['id→user_id'],
      },
    ]);
  });
});

describe('importDdl — 여러 기능', () => {
  const { data, warnings } = importDdl(fixture('shop.sql'));
  const s = shape(data);
  const ent = (n: string) => s.entities.find((e) => e.pName === n)!;

  it('경고 없이 해석', () => expect(warnings).toEqual([]));

  it('따옴표 이스케이프, 예약어 테이블, DECIMAL 정규화', () => {
    expect(ent('member').columns[1]!.comment).toBe("it's 로그인용");
    expect(ent('order').columns.find((c) => c.pName === 'total')).toMatchObject({
      type: 'DECIMAL(12,2)',
      default: '0',
    });
  });

  it('복합 FK는 관계 하나, 자기참조·인라인 REFERENCES(컬럼 생략)·1:1', () => {
    expect(s.relations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          parent: 'order',
          child: 'order_item',
          identifying: true,
          columns: ['member_id→member_id', 'order_no→order_no'],
        }),
        expect.objectContaining({ parent: 'category', child: 'category', identifying: false }),
        expect.objectContaining({
          parent: 'member',
          child: 'member_profile',
          identifying: true,
          cardinality: 'ZERO_OR_ONE',
        }),
      ]),
    );
    expect(s.relations).toHaveLength(5);
  });

  it('CREATE INDEX·UNIQUE INDEX·COMMENT ON COLUMN', () => {
    expect(ent('order_item').indexes).toEqual([
      { name: 'ix_item_category', unique: false, columns: ['category_id'] },
    ]);
    expect(ent('category').indexes).toEqual([
      { name: 'uq_category_name', unique: true, columns: ['parent_id', 'name'] },
    ]);
    expect(ent('order_item').columns.find((c) => c.pName === 'qty')!.comment).toBe('수량');
  });
});

describe('importDdl — 방언별 입력', () => {
  it('PostgreSQL pg_dump 형식', () => {
    const { data, warnings } = importDdl(`
      CREATE TABLE public.users (
        id bigint NOT NULL,
        name character varying(20) DEFAULT 'x'::character varying,
        at timestamp with time zone DEFAULT now() NOT NULL,
        tags text[]
      );
      ALTER TABLE public.users OWNER TO app;
      CREATE SEQUENCE public.users_id_seq;
      ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);
      ALTER TABLE ONLY public.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
      CREATE TABLE posts (id SERIAL PRIMARY KEY, user_id bigint REFERENCES users (id) ON DELETE SET NULL);
      COMMENT ON TABLE public.users IS '사용자';
      COMMENT ON COLUMN public.users.name IS '이름';
    `);
    expect(warnings).toEqual(['지원하지 않는 구문을 건너뛰었습니다: CREATE SEQUENCE public…']);
    const s = shape(data);
    expect(s.entities[0]).toMatchObject({
      pName: 'users',
      comment: '사용자',
      columns: [
        expect.objectContaining({
          pName: 'id',
          pk: true,
          default: "nextval('public.users_id_seq'::regclass)",
        }),
        expect.objectContaining({
          pName: 'name',
          type: 'character varying(20)',
          default: "'x'::character varying",
          comment: '이름',
        }),
        expect.objectContaining({
          pName: 'at',
          type: 'timestamp with time zone',
          default: 'now()',
          nullable: false,
        }),
        expect.objectContaining({ pName: 'tags', type: 'text[]' }),
      ],
    });
    expect(s.entities[1]!.columns[0]).toMatchObject({
      pName: 'id',
      type: 'INTEGER',
      autoIncrement: true,
      pk: true,
    });
    expect(s.relations).toEqual([
      expect.objectContaining({ parent: 'users', child: 'posts', identifying: false }),
    ]);
  });

  it('SQL Server 스크립트(대괄호·GO·IDENTITY·기본값 제약·확장 속성)', () => {
    const { data, warnings } = importDdl(`
      CREATE TABLE [dbo].[Order Detail](
        [Id] [int] IDENTITY(1,1) NOT NULL,
        [Price] [decimal](10, 2) NULL,
        CONSTRAINT [PK_OD] PRIMARY KEY CLUSTERED ([Id] ASC)
      )
      GO
      ALTER TABLE [dbo].[Order Detail] ADD CONSTRAINT [DF_Price] DEFAULT ((0)) FOR [Price]
      GO
      ALTER TABLE [dbo].[Order Detail] WITH CHECK ADD CONSTRAINT [FK_self] FOREIGN KEY([Id]) REFERENCES [dbo].[Order Detail] ([Id])
      GO
      ALTER TABLE [dbo].[Order Detail] CHECK CONSTRAINT [FK_self]
      GO
      EXEC sys.sp_addextendedproperty @name=N'MS_Description', @value=N'가격', @level0type=N'SCHEMA',@level0name=N'dbo', @level1type=N'TABLE',@level1name=N'Order Detail', @level2type=N'COLUMN',@level2name=N'Price'
      GO
      EXEC sp_addextendedproperty 'MS_Description', N'주문 상세', 'SCHEMA', 'dbo', 'TABLE', 'Order Detail'
    `);
    expect(warnings).toEqual([]);
    const e = shape(data).entities[0]!;
    expect(e.pName).toBe('Order Detail');
    expect(e.comment).toBe('주문 상세');
    expect(e.columns).toEqual([
      expect.objectContaining({ pName: 'Id', type: 'int', autoIncrement: true, pk: true }),
      expect.objectContaining({
        pName: 'Price',
        type: 'decimal(10,2)',
        default: '((0))',
        comment: '가격',
      }),
    ]);
    expect(data.relations).toHaveLength(1);
  });

  it('Oracle·SQLite 구문', () => {
    const { data, warnings } = importDdl(`
      CREATE TABLE dept (deptno NUMBER(2) GENERATED ALWAYS AS IDENTITY, dname VARCHAR2(14) CONSTRAINT dname_nn NOT NULL,
        CONSTRAINT pk_dept PRIMARY KEY (deptno));
      CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY AUTOINCREMENT, v, w TEXT COLLATE NOCASE CHECK (w <> ''));
    `);
    expect(warnings).toEqual([]);
    const s = shape(data);
    expect(s.entities[0]!.columns).toEqual([
      expect.objectContaining({
        pName: 'deptno',
        type: 'NUMBER(2)',
        autoIncrement: true,
        pk: true,
      }),
      expect.objectContaining({ pName: 'dname', type: 'VARCHAR2(14)', nullable: false }),
    ]);
    expect(s.entities[1]!.columns.map((c) => [c.pName, c.type, c.autoIncrement])).toEqual([
      ['id', 'INTEGER', true],
      ['v', '', false],
      ['w', 'TEXT', false],
    ]);
  });

  it('MySQL 인라인 KEY·UNIQUE KEY·CHARACTER SET·ON UPDATE·# 주석', () => {
    const { data } = importDdl(`
      # 덤프
      CREATE TABLE a (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        code VARCHAR(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
        upd TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uk_code (code),
        KEY ix_upd (upd)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `);
    const e = shape(data).entities[0]!;
    expect(e.columns.map((c) => [c.pName, c.type, c.default])).toEqual([
      ['id', 'INT UNSIGNED', ''],
      ['code', 'VARCHAR(10)', ''],
      ['upd', 'TIMESTAMP', 'CURRENT_TIMESTAMP'],
    ]);
    expect(e.indexes.map((i) => [i.name, i.unique])).toEqual([
      ['uk_code', true],
      ['ix_upd', false],
    ]);
  });
});

describe('importDdl — 건너뛰기와 경고', () => {
  it('문자열 안의 ; 와 -- 는 문장을 자르지 않는다', () => {
    const { data } = importDdl("CREATE TABLE t (a TEXT DEFAULT 'x;y -- z' COMMENT 'c;');");
    expect(data.entities[0]!.columns[0]).toMatchObject({ default: "'x;y -- z'", comment: 'c;' });
  });

  it('없는 참조 테이블·PK 아닌 참조·중복 정의·식 인덱스·해석 실패를 알린다', () => {
    const { data, warnings } = importDdl(`
      CREATE TABLE p (id INT PRIMARY KEY, code INT UNIQUE);
      CREATE TABLE c (id INT, pid INT REFERENCES nowhere (id), code INT REFERENCES p (code), id INT,
        FOREIGN KEY (pid, code) REFERENCES p (id));
      CREATE TABLE p (x INT);
      CREATE TABLE copy AS SELECT * FROM p;
      CREATE INDEX ix_expr ON c (lower(code));
      CREATE INDEX ix_missing ON c (nope);
      CREATE INDEX ON ghost (a);
      ALTER TABLE c DROP COLUMN code;
      CREATE TABLE broken (a INT;
      CREATE TABLE q (a INT, PRIMARY KEY (a, b), FULLTEXT KEY ft (a));
    `);
    expect(warnings).toEqual([
      '[c.id] 컬럼이 두 번 정의되어 뒤의 것을 건너뛰었습니다.',
      '[p] 테이블이 두 번 정의되어 뒤의 것을 건너뛰었습니다.',
      '[copy] CREATE TABLE … AS/LIKE 구문은 지원하지 않아 건너뛰었습니다.',
      '[ix_expr] 식 인덱스는 지원하지 않아 건너뛰었습니다.',
      '[ghost] 테이블이 스크립트에 없어 해당 구문을 건너뛰었습니다.',
      '[c] 지원하지 않는 ALTER TABLE 구문을 건너뛰었습니다: DROP COLUMN code…',
      '해석하지 못한 구문을 건너뛰었습니다(괄호가 닫히지 않았습니다.): CREATE TABLE broken (…',
      '[q]의 FULLTEXT 인덱스는 지원하지 않아 건너뛰었습니다.',
      '[c] 인덱스의 컬럼을 찾지 못해 건너뛰었습니다: nope',
      '[q] PK 컬럼 [b]이(가) 없습니다.',
      '[c(pid) → nowhere] 참조 테이블이 스크립트에 없어 관계를 만들지 않았습니다.',
      '[c(code) → p] PK가 아닌 컬럼을 참조하는 FK는 관계로 만들지 않았습니다.',
      '[c(pid, code) → p] 컬럼을 맞출 수 없어 관계를 만들지 않았습니다.',
    ]);
    expect(data.relations).toEqual([]);
  });
});
