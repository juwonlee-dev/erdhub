import type { DiagramData } from '@erdhub/domain';
import { describe, expect, it } from 'vitest';
import { importDdl } from '../import-ddl.js';
import { parseColumnLine } from './common.js';
import { exportDot, importDot } from './dot.js';
import { exportDrawio, importDrawio } from './drawio.js';
import { exportErwin, importErwin } from './erwin.js';
import {
  exportErwinBinary,
  importErwinBinary,
  isErwinBinary,
  roundTripErwin,
} from './erwin-bin.js';
import { exportGraphml, importGraphml } from './graphml.js';
import { exportIdeaUml, importIdeaUml } from './idea.js';
import { DIAGRAM_FORMATS, detectFormat } from './index.js';
import { exportMermaid, importMermaid } from './mermaid.js';
import { exportPlantUml, importPlantUml } from './plantuml.js';
import { parseXml } from './xml.js';

/** 팀 1 : N 회원(비식별), 회원 1 : N 주문(비식별), 주문 1 : N 주문상품(식별, 복합 PK) */
function sample(): DiagramData {
  const { data } = importDdl(`
    CREATE TABLE team (id BIGINT PRIMARY KEY, name VARCHAR(100) NOT NULL UNIQUE);
    CREATE TABLE member (
      id BIGINT PRIMARY KEY, email VARCHAR(255) NOT NULL, team_id BIGINT,
      FOREIGN KEY (team_id) REFERENCES team(id));
    CREATE TABLE orders (id BIGINT PRIMARY KEY, member_id BIGINT NOT NULL, total DECIMAL(10,2),
      FOREIGN KEY (member_id) REFERENCES member(id));
    CREATE TABLE order_item (order_id BIGINT, line INT, qty INT NOT NULL,
      PRIMARY KEY (order_id, line), FOREIGN KEY (order_id) REFERENCES orders(id));
  `);
  data.entities.forEach((e, i) => (e.position = { x: 100 + i * 300, y: 80 + (i % 2) * 200 }));
  data.entities.find((e) => e.pName === 'member')!.name = '회원';
  data.entities.find((e) => e.pName === 'member')!.columns.find((c) => c.pName === 'email')!.name =
    '이메일';
  return data;
}

/** 비교용 요약: 엔티티(이름·컬럼 속성), 관계(부모→자식, FK 컬럼, 식별, 카디널리티) */
function shape(d: DiagramData, opts: { types?: boolean; logical?: boolean } = {}) {
  const name = new Map(d.entities.map((e) => [e.id, e.pName]));
  const col = new Map(d.entities.flatMap((e) => e.columns.map((c) => [c.id, c.pName])));
  return {
    entities: d.entities
      .map((e) => ({
        pName: e.pName,
        ...(opts.logical ? { name: e.name } : {}),
        columns: e.columns.map((c) => ({
          pName: c.pName,
          pk: c.pk,
          ...(opts.types === false ? {} : { type: c.type, nullable: c.nullable }),
          ...(opts.logical ? { name: c.name } : {}),
        })),
      }))
      .sort((a, b) => a.pName.localeCompare(b.pName)),
    relations: d.relations
      .map((r) => ({
        parent: name.get(r.parentId),
        child: name.get(r.childId),
        identifying: r.identifying,
        cardinality: r.cardinality,
        fk: r.mappings.map((m) => col.get(m.childColumnId)),
      }))
      .sort((a, b) => `${a.child}${a.parent}`.localeCompare(`${b.child}${b.parent}`)),
  };
}

const positions = (d: DiagramData) =>
  Object.fromEntries(d.entities.map((e) => [e.pName, e.position]));

describe('다이어그램 형식: 내보낸 것을 다시 가져오면 같다', () => {
  const data = sample();
  const want = shape(data, { logical: true });

  it('Mermaid', () => {
    const md = exportMermaid(data);
    expect(md).toContain('```mermaid\nerDiagram');
    expect(md).toContain('member ||..o{ orders : ""');
    expect(md).toContain('orders ||--o{ order_item');
    const back = importMermaid(md);
    expect(back.warnings).toEqual([]);
    // Mermaid 표기는 NOT NULL을 담지 못한다
    expect(shape(back.data, { types: false, logical: true })).toEqual(
      shape(data, { types: false, logical: true }),
    );
    expect(back.data.entities.find((e) => e.pName === 'orders')!.columns[2]!.type).toBe(
      'DECIMAL(10,2)',
    );
  });

  it('PlantUML', () => {
    const puml = exportPlantUml(data);
    expect(puml).toContain('entity "회원" as member {');
    expect(puml).toContain('  * id : BIGINT <<PK>>');
    expect(shape(importPlantUml(puml).data, { logical: true })).toEqual(want);
  });

  it('Graphviz(위치 없음·있음)', () => {
    expect(shape(importDot(exportDot(data)).data, { logical: true })).toEqual(want);
    const dot = exportDot(data, true);
    expect(dot).toContain('layout=neato');
    const back = importDot(dot).data;
    expect(shape(back, { logical: true })).toEqual(want);
    // 위치: 상대 배치가 같다(가져올 때 원점은 옮겨진다)
    const p = positions(back);
    const o = positions(data);
    expect(p.member!.x - p.team!.x).toBe(o.member!.x - o.team!.x);
    expect(p.member!.y - p.team!.y).toBe(o.member!.y - o.team!.y);
  });

  it('yEd GraphML', () => {
    const xml = exportGraphml(data);
    const back = importGraphml(xml).data;
    expect(shape(back, { logical: true })).toEqual(want);
    expect(positions(back)).toEqual(positions(data));
  });

  it('draw.io', async () => {
    const back = (await importDrawio(exportDrawio(data))).data;
    expect(shape(back, { logical: true })).toEqual(want);
    expect(positions(back)).toEqual(positions(data));
  });

  it('IDEA .uml은 테이블 위치만', () => {
    const uml = exportIdeaUml(data);
    expect(uml).toContain('<node x="400.0" y="280.0">erdhub.public.member</node>');
    expect(uml).toContain('source="erdhub.public.member" target="erdhub.public.team"');
    const back = importIdeaUml(uml);
    expect(back.data.entities.map((e) => e.pName)).toEqual([
      'team',
      'member',
      'orders',
      'order_item',
    ]);
    expect(positions(back.data)).toEqual(positions(data));
    expect(back.warnings[1]).toBe('관계 3개는 컬럼 정보가 없어 가져오지 않았습니다.');
  });

  it('erwin XML', () => {
    const xml = exportErwin(data);
    expect(xml).toContain('<ERwin4 xmlns="http://www.ca.com/erwin/data"');
    expect(xml).toContain('<Physical_Data_Type>DECIMAL(10,2)</Physical_Data_Type>');
    const back = importErwin(xml).data;
    expect(shape(back, { logical: true })).toEqual(want);
    expect(positions(back)).toEqual(positions(data));
  });

  it('erwin 바이너리(.erwin)', async () => {
    const withComment = structuredClone(data);
    withComment.entities.find((e) => e.pName === 'member')!.comment = '회원 정보·탈퇴 포함 ㈜ — 😀';
    const bytes = await exportErwinBinary(withComment);
    expect(isErwinBinary(bytes)).toBe(true);
    // 객체 단위로 읽고 다시 써도 바이트가 같다
    expect(roundTripErwin(bytes)).toEqual(bytes);
    const back = importErwinBinary(bytes);
    expect(back.warnings).toEqual([]);
    expect(shape(back.data, { logical: true })).toEqual(want);
    // CP949에 없는 글자(—, 이모지)는 ?가 된다
    expect(back.data.entities.find((e) => e.pName === 'member')!.comment).toBe(
      '회원 정보·탈퇴 포함 ㈜ ? ?',
    );
    for (const e of back.data.entities) {
      const was = withComment.entities.find((x) => x.pName === e.pName)!.position;
      expect(Math.abs(e.position.x - was.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(e.position.y - was.y)).toBeLessThanOrEqual(2);
    }
    expect(() => importErwinBinary(new TextEncoder().encode('<ERwin4/>'))).toThrow(
      'erwin(.erwin) 파일이 아닙니다.',
    );
  });

  it('형식 목록·자동 판별', async () => {
    for (const f of DIAGRAM_FORMATS) {
      const text = f.write(data);
      expect(detectFormat(`erd.${f.ext}`, text)).toBe(f.id);
      expect(detectFormat('erd.txt', text)).toBe(f.id);
      expect((await f.read(text)).data.entities).toHaveLength(4);
    }
  });
});

describe('다른 도구가 만든 파일', () => {
  it('Mermaid 문서 예제(뒤집힌 방향·단어 표기·FK 자동 생성)', () => {
    const r = importMermaid(`
# 주문 모델
\`\`\`mermaid
erDiagram
    CUSTOMER ||--o{ ORDER : places
    ORDER ||--|{ LINE-ITEM : contains
    CUSTOMER }|..|{ DELIVERY-ADDRESS : uses
    CUSTOMER {
        string name
        string custNumber PK
    }
    ORDER {
        int orderNumber PK
        string deliveryAddress
    }
    LINE-ITEM }o--|| PRODUCT : has
    PRODUCT {
        string code PK "상품 코드"
    }
    ORDER one or more to only one SHIPPER : ships
    SHIPPER { int id PK }
    SPLIT { int a PK
      string b }
\`\`\``);
    const s = shape(r.data);
    expect(r.warnings).toContain(
      '[CUSTOMER - DELIVERY-ADDRESS] 다대다 관계는 가져오지 않았습니다.',
    );
    expect(s.relations).toEqual(
      expect.arrayContaining([
        {
          parent: 'CUSTOMER',
          child: 'ORDER',
          // Mermaid의 --는 식별 관계: ORDER의 PK가 (orderNumber, custNumber)가 된다
          identifying: true,
          cardinality: 'ZERO_OR_MANY',
          fk: ['custNumber'],
        },
        {
          parent: 'ORDER',
          child: 'LINE-ITEM',
          identifying: true,
          cardinality: 'ONE_OR_MANY',
          fk: ['orderNumber', 'custNumber'],
        },
        {
          parent: 'PRODUCT',
          child: 'LINE-ITEM',
          identifying: true,
          cardinality: 'ZERO_OR_MANY',
          fk: ['code'],
        },
      ]),
    );
    // FK가 없던 ORDER에 custNumber·SHIPPER_id(둘 다 식별 관계라 PK)가 생겼다
    expect(s.entities.find((e) => e.pName === 'ORDER')!.columns.map((c) => c.pName)).toEqual([
      'orderNumber',
      'custNumber',
      'SHIPPER_id',
      'deliveryAddress',
    ]);
    expect(r.data.entities.find((e) => e.pName === 'PRODUCT')!.columns[0]!.name).toBe('상품 코드');
    // 한 줄·여러 줄에 걸친 블록
    expect(s.entities.find((e) => e.pName === 'SHIPPER')!.columns.map((c) => c.pName)).toEqual([
      'id',
    ]);
    expect(s.entities.find((e) => e.pName === 'SPLIT')!.columns.map((c) => c.pName)).toEqual([
      'a',
      'b',
    ]);
  });

  it('PlantUML IE 예제', () => {
    const r = importPlantUml(`@startuml
' 주석
entity Entity01 {
  * identifying_attribute
  --
  * mandatory_attribute
  optional_attribute
}
entity Entity02 {
  * e2_id : number <<generated>>
  --
  * e1_id : number <<FK>>
  other_details : text
}
Entity01 ||..o{ Entity02
@enduml`);
    expect(r.warnings).toEqual([
      '[Entity02 → Entity01] 부모에 PK가 없어 관계를 만들지 않았습니다.',
    ]);
    const e2 = r.data.entities[1]!;
    expect(e2.columns.map((c) => [c.pName, c.type, c.nullable, c.autoIncrement])).toEqual([
      ['e2_id', 'number', false, true],
      ['e1_id', 'number', false, false],
      ['other_details', 'text', true, false],
    ]);
  });

  it('Graphviz: SchemaSpy식 HTML 표·레코드 라벨·화살표', () => {
    const r = importDot(`digraph "schema" {
  graph [rankdir="RL"];
  "users" [label=<<TABLE BORDER="0" CELLBORDER="1">
    <TR><TD BGCOLOR="#9bab96"><B>users</B></TD></TR>
    <TR><TD PORT="id">PK id<BR/></TD><TD>serial</TD></TR>
    <TR><TD PORT="email">email</TD><TD>text</TD></TR>
  </TABLE>>];
  posts [shape=record, label="{posts|<id> PK id : int\\l|<uid> author : int\\l}"];
  // 자식 → 부모, 꼬리 쪽 까마귀발
  "posts":"uid":w -> "users":"id":e [arrowhead=none, dir=back, arrowtail=crowodot];
}`);
    const s = shape(r.data);
    expect(s.entities.map((e) => e.columns.map((c) => c.pName))).toEqual([
      ['id', 'author'],
      ['id', 'email'],
    ]);
    expect(s.relations).toEqual([
      {
        parent: 'users',
        child: 'posts',
        identifying: false,
        cardinality: 'ZERO_OR_MANY',
        fk: ['author'],
      },
    ]);
  });

  it('Graphviz: dot -Tdot 출력의 pos(위쪽이 +y)', () => {
    const r = importDot(`digraph G {
  graph [bb="0,0,300,200"];
  a [label="a", pos="50,150", width=1, height=0.5];
  b [label="b", pos="250,50", width=1, height=0.5];
  a -> b;
}`);
    const p = positions(r.data);
    expect(p.a).toEqual({ x: 40, y: 40 });
    expect(p.b).toEqual({ x: 240, y: 140 });
  });

  it('yEd: 일반 노드(라벨 한 개에 여러 줄)와 화살표 방향', () => {
    const r = importGraphml(`<?xml version="1.0"?>
<graphml xmlns="http://graphml.graphdrawing.org/xmlns" xmlns:y="http://www.yworks.com/xml/graphml">
  <graph id="G" edgedefault="directed">
    <node id="n0"><data key="d0"><y:ShapeNode><y:Geometry x="10" y="20" width="100" height="60"/>
      <y:NodeLabel>dept&#10;PK dept_no: INT&#10;dname: VARCHAR(30)</y:NodeLabel></y:ShapeNode></data></node>
    <node id="n1"><data key="d0"><y:ShapeNode><y:Geometry x="300" y="20" width="100" height="60"/>
      <y:NodeLabel>emp&#10;PK empno: INT&#10;FK dept_no: INT</y:NodeLabel></y:ShapeNode></data></node>
    <edge id="e0" source="n1" target="n0"><data key="d1"><y:PolyLineEdge>
      <y:LineStyle type="dashed"/><y:Arrows source="crows_foot_many_optional" target="crows_foot_one_mandatory"/>
    </y:PolyLineEdge></data></edge>
  </graph>
</graphml>`);
    expect(shape(r.data).relations).toEqual([
      {
        parent: 'dept',
        child: 'emp',
        identifying: false,
        cardinality: 'ZERO_OR_MANY',
        fk: ['dept_no'],
      },
    ]);
    expect(positions(r.data).emp).toEqual({ x: 300, y: 20 });
  });

  it('draw.io: 압축된 파일, 표(shape=table) 줄, html 값', async () => {
    const model = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="t" value="&lt;b&gt;Users&lt;/b&gt;" style="shape=table;html=1;" vertex="1" parent="1"><mxGeometry x="40" y="60" width="180" height="90" as="geometry"/></mxCell>
<mxCell id="r1" value="" style="shape=tableRow;" vertex="1" parent="t"><mxGeometry y="30" width="180" height="30" as="geometry"/></mxCell>
<mxCell id="r1a" value="PK" style="shape=partialRectangle;" vertex="1" parent="r1"><mxGeometry width="30" height="30" as="geometry"/></mxCell>
<mxCell id="r1b" value="id int" style="shape=partialRectangle;" vertex="1" parent="r1"><mxGeometry x="30" width="150" height="30" as="geometry"/></mxCell>
<UserObject label="Posts" id="p"><mxCell style="swimlane;" vertex="1" parent="1"><mxGeometry x="300" y="60" width="180" height="90" as="geometry"/></mxCell></UserObject>
<mxCell id="p1" value="+ user_id: int&lt;br&gt;+ title: text" style="text;html=1;" vertex="1" parent="p"><mxGeometry y="26" width="180" height="52" as="geometry"/></mxCell>
<mxCell id="e" style="endArrow=ERmandOne;startArrow=ERzeroToMany;" edge="1" parent="1" source="p1" target="r1b"><mxGeometry relative="1" as="geometry"/></mxCell>
</root></mxGraphModel>`;
    // draw.io 압축: encodeURIComponent → deflate-raw → base64
    const bytes = new TextEncoder().encode(encodeURIComponent(model));
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const b64 = Buffer.from(await new Response(stream).arrayBuffer()).toString('base64');
    const r = await importDrawio(`<mxfile><diagram id="x" name="p">${b64}</diagram></mxfile>`);
    expect(shape(r.data)).toEqual({
      entities: [
        {
          pName: 'Posts',
          columns: [
            { pName: 'user_id', pk: false, type: 'int', nullable: true },
            { pName: 'title', pk: false, type: 'text', nullable: true },
          ],
        },
        { pName: 'Users', columns: [{ pName: 'id', pk: true, type: 'int', nullable: false }] },
      ],
      relations: [
        {
          parent: 'Users',
          child: 'Posts',
          identifying: false,
          cardinality: 'ZERO_OR_MANY',
          fk: ['user_id'],
        },
      ],
    });
    expect(positions(r.data).Posts).toEqual({ x: 300, y: 60 });
  });

  it('erwin: 다른 이름의 FK(부모 속성 참조로 대응), 기본 속성만 있는 모델', () => {
    const r = importErwin(`<?xml version="1.0"?>
<ERwin4 xmlns="http://www.ca.com/erwin/data"><Model id="m">
<Entity_Groups>
  <Entity id="E1" name="부서"><EntityProps><Physical_Name>DEPT</Physical_Name></EntityProps>
    <Attribute_Groups><Attribute id="A1" name="부서번호"><AttributeProps>
      <Physical_Name>DEPT_NO</Physical_Name><Physical_Data_Type>NUMBER(4)</Physical_Data_Type>
      <Null_Option_Type>1</Null_Option_Type><Type>100</Type></AttributeProps></Attribute></Attribute_Groups>
  </Entity>
  <Entity id="E2" name="사원"><EntityProps><Physical_Name>EMP</Physical_Name></EntityProps>
    <Attribute_Groups>
      <Attribute id="A2" name="사번"><AttributeProps><Physical_Name>EMPNO</Physical_Name>
        <Physical_Data_Type>NUMBER(6)</Physical_Data_Type><Type>100</Type></AttributeProps></Attribute>
      <Attribute id="A3" name="소속"><AttributeProps><Physical_Name>WORK_DEPT</Physical_Name>
        <Physical_Data_Type>NUMBER(4)</Physical_Data_Type><Null_Option_Type>0</Null_Option_Type>
        <Parent_Relationship_Ref>R1</Parent_Relationship_Ref><Parent_Attribute_Ref>A1</Parent_Attribute_Ref></AttributeProps></Attribute>
    </Attribute_Groups>
  </Entity>
</Entity_Groups>
<Relationship_Groups><Relationship id="R1" name="R/1"><RelationshipProps>
  <Relationship_Type>7</Relationship_Type><Parent_Entity_Ref>E1</Parent_Entity_Ref>
  <Child_Entity_Ref>E2</Child_Entity_Ref><Cardinality>-1</Cardinality></RelationshipProps></Relationship></Relationship_Groups>
</Model></ERwin4>`);
    expect(shape(r.data, { logical: true })).toEqual({
      entities: [
        {
          pName: 'DEPT',
          name: '부서',
          columns: [
            { pName: 'DEPT_NO', name: '부서번호', pk: true, type: 'NUMBER(4)', nullable: false },
          ],
        },
        {
          pName: 'EMP',
          name: '사원',
          columns: [
            { pName: 'EMPNO', name: '사번', pk: true, type: 'NUMBER(6)', nullable: false },
            { pName: 'WORK_DEPT', name: '소속', pk: false, type: 'NUMBER(4)', nullable: true },
          ],
        },
      ],
      relations: [
        {
          parent: 'DEPT',
          child: 'EMP',
          identifying: false,
          cardinality: 'ZERO_OR_MANY',
          fk: ['WORK_DEPT'],
        },
      ],
    });
    expect(() => importErwin('<Diagram/>')).toThrow('erwin XML 파일이 아닙니다');
  });

  it('IDEA: 실제 데이터 소스 이름과 컬럼을 가리키는 끝', () => {
    const r = importIdeaUml(`<?xml version="1.0" encoding="UTF-8"?>
<Diagram><ID>DatabaseTables</ID><nodes>
<node x="-120.5" y="40.0">5f1c2d3e-aaaa.public.member</node>
<node x="200.0" y="40.0">5f1c2d3e-aaaa.public.team</node>
</nodes><edges>
<edge source="5f1c2d3e-aaaa.public.member.team_id" target="5f1c2d3e-aaaa.public.team.id" relationship="REFERENCES"/>
</edges></Diagram>`);
    expect(positions(r.data)).toEqual({ member: { x: -120, y: 40 }, team: { x: 200, y: 40 } });
    expect(r.warnings[1]).toBe('관계 1개는 컬럼 정보가 없어 가져오지 않았습니다.');
  });

  it('잘못된 파일은 알기 쉬운 오류', async () => {
    expect(() => importMermaid('flowchart LR\n A --> B')).toThrow('erDiagram을 찾지 못했습니다.');
    expect(() => importGraphml('<svg/>')).toThrow('GraphML 파일이 아닙니다.');
    expect(() => importGraphml('<graphml><graph>')).toThrow('닫히지 않았습니다');
    expect(() => importDot('not a graph')).toThrow('graph { … } 를 찾지 못했습니다.');
    await expect(importDrawio('<mxfile><diagram></diagram></mxfile>')).rejects.toThrow('draw.io');
  });
});

describe('컬럼 줄 읽기', () => {
  it.each([
    ['PK id: BIGINT', { pName: 'id', type: 'BIGINT', pk: true }],
    ['PK,FK order_id: BIGINT', { pName: 'order_id', type: 'BIGINT', pk: true, fk: true }],
    ['+ name : varchar(20)', { pName: 'name', type: 'varchar(20)', pk: false }],
    ['🔑 code CHAR(3) NOT NULL', { pName: 'code', type: 'CHAR(3)', pk: true, nullable: false }],
    [
      'email: VARCHAR(255) UNIQUE -- 이메일',
      { pName: 'email', type: 'VARCHAR(255)', pk: false, unique: true, name: '이메일' },
    ],
    ['id int (PK)', { pName: 'id', type: 'int', pk: true }],
    ['"quoted": text NULL', { pName: 'quoted', type: 'text', pk: false, nullable: true }],
  ])('%s', (line, want) => {
    expect(parseColumnLine(line)).toEqual(want);
  });
  it('구분선·빈 줄은 무시', () => {
    expect(parseColumnLine('----')).toBeNull();
    expect(parseColumnLine('   ')).toBeNull();
  });
});

describe('XML 읽기', () => {
  it('주석·CDATA·선언·엔티티·따옴표 안의 > 를 처리', () => {
    const el = parseXml(`<?xml version="1.0"?>
<!DOCTYPE x>
<!-- 머리 주석 -->
<a k='1 > 0' j="&lt;b&gt;&amp;&#65;&#x42;">앞<b/><![CDATA[<raw & text>]]><!-- 안쪽 --></a>`);
    expect(el.attrs).toEqual({ k: '1 > 0', j: '<b>&AB' });
    expect(el.text).toBe('앞<raw & text>');
    expect(el.parts.map((p) => (typeof p === 'string' ? p : `<${p.name}>`))).toEqual([
      '앞',
      '<b>',
      '<raw & text>',
    ]);
  });

  it('깨진 XML은 위치를 알려 주는 오류', () => {
    expect(() => parseXml('<a><![CDATA[x</a>')).toThrow('CDATA가 닫히지 않았습니다.');
    expect(() => parseXml('<a><b></a>')).toThrow('닫는 태그가 맞지 않습니다: </a>');
    expect(() => parseXml('<a k="1"')).toThrow('태그가 닫히지 않았습니다.');
    expect(() => parseXml('< >')).toThrow('태그 이름이 없습니다.');
    expect(() => parseXml('<!-- 주석만 -->')).toThrow('XML 내용이 없습니다.');
  });
});

describe('형식별 예외 경우', () => {
  it('erwin 바이너리: 자기 참조·여러 방향 관계, PK 없는 부모, 겹치는 물리명', async () => {
    const { data } = importDdl(`
      CREATE TABLE dept (id INT PRIMARY KEY, parent_id INT, made DATE, photo BLOB, uid UUID, shape GEOMETRY,
        FOREIGN KEY (parent_id) REFERENCES dept(id));
      CREATE TABLE emp (id INT PRIMARY KEY, dept_id INT, FOREIGN KEY (dept_id) REFERENCES dept(id));
      CREATE TABLE boss (id INT PRIMARY KEY, dept_id INT, FOREIGN KEY (dept_id) REFERENCES dept(id));
      CREATE TABLE side (id INT PRIMARY KEY, dept_id INT, FOREIGN KEY (dept_id) REFERENCES dept(id));
      CREATE TABLE loose (code VARCHAR(10));
      CREATE TABLE child_of_loose (id INT PRIMARY KEY, code VARCHAR(10));
    `);
    const at = (p: string, x: number, y: number) =>
      (data.entities.find((e) => e.pName === p)!.position = { x, y });
    at('dept', 1000, 1000);
    at('emp', 1000, 2000); // 아래
    at('boss', 1000, 0); // 위
    at('side', 0, 1000); // 왼쪽
    at('loose', 2000, 0);
    at('child_of_loose', 2000, 1000);
    const loose = data.entities.find((e) => e.pName === 'loose')!;
    const col = data.entities.find((e) => e.pName === 'child_of_loose')!.columns[1]!;
    // PK 없는 부모로 가는 관계는 erwin에 쓰지 않는다
    data.relations.push({
      id: 'x',
      parentId: loose.id,
      childId: data.entities.find((e) => e.pName === 'child_of_loose')!.id,
      identifying: false,
      cardinality: 'ZERO_OR_MANY',
      mappings: [{ parentColumnId: loose.columns[0]!.id, childColumnId: col.id }],
    });
    // 물리명이 겹치면 가져올 때 _2를 붙인다
    data.entities.push({ ...structuredClone(loose), id: 'dup', columns: [] });
    const back = importErwinBinary(await exportErwinBinary(data));
    expect(back.warnings).toEqual(['[loose] 물리명이 겹쳐 loose_2(으)로 바꿨습니다.']);
    expect(back.data.entities.map((e) => e.pName).sort()).toEqual(
      ['boss', 'child_of_loose', 'dept', 'emp', 'loose', 'loose_2', 'side'].sort(),
    );
    expect(back.data.relations).toHaveLength(4);
    const dept = back.data.entities.find((e) => e.pName === 'dept')!;
    expect(dept.columns.map((c) => c.type)).toEqual([
      'INT',
      'INT',
      'DATE',
      'BLOB',
      'UUID',
      'GEOMETRY',
    ]);
    const self = back.data.relations.find((r) => r.parentId === dept.id && r.childId === dept.id)!;
    expect(self.mappings).toHaveLength(1);
  });

  it('erwin: 다대다 경고, FK 속성이 없으면 만들고, 위치와 식별 관계를 읽는다', () => {
    const ent = (id: string, pName: string, attrs: string) =>
      `<Entity id="${id}" name="${pName}"><EntityProps><Physical_Name>${pName}</Physical_Name></EntityProps><Attribute_Groups>${attrs}</Attribute_Groups></Entity>`;
    const pk = (id: string, n: string) =>
      `<Attribute id="${id}" name="${n}"><AttributeProps><Physical_Name>${n}</Physical_Name><Physical_Data_Type>INT</Physical_Data_Type><Null_Option_Type>1</Null_Option_Type><Type>100</Type></AttributeProps></Attribute>`;
    const rel = (id: string, type: number, p: string, c: string) =>
      `<Relationship id="${id}"><RelationshipProps><Relationship_Type>${type}</Relationship_Type><Parent_Entity_Ref>${p}</Parent_Entity_Ref><Child_Entity_Ref>${c}</Child_Entity_Ref><Cardinality>-2</Cardinality></RelationshipProps></Relationship>`;
    const r = importErwin(`<ERwin4><Model>
<Entity_Groups>${ent('E1', 'ORDERS', pk('A1', 'ORDER_NO'))}${ent('E2', 'ITEM', pk('A2', 'SEQ'))}${ent('E3', 'TAG', pk('A3', 'ID'))}</Entity_Groups>
<Relationship_Groups>${rel('R1', 2, 'E1', 'E2')}${rel('R2', 4, 'E2', 'E3')}</Relationship_Groups>
<Drawing_Object_Entity><Drawing_Object_EntityProps><DO_Reference_Object_Ref>E2</DO_Reference_Object_Ref><DO_Location>(300,-40,540,60)</DO_Location></Drawing_Object_EntityProps></Drawing_Object_Entity>
</Model></ERwin4>`);
    expect(r.warnings).toContain('[R2] 다대다 관계는 가져오지 않았습니다.');
    const item = r.data.entities.find((e) => e.pName === 'ITEM')!;
    expect(item.position).toEqual({ x: 300, y: -40 });
    // 식별 관계라 부모 PK가 자식 PK로 생긴다
    expect(item.columns.map((c) => [c.pName, c.pk])).toEqual([
      ['SEQ', true],
      ['ORDER_NO', true],
    ]);
    expect(r.data.relations[0]).toMatchObject({ identifying: true, cardinality: 'ONE_OR_MANY' });
    expect(() => importErwin('<ERwin4><Model/></ERwin4>')).toThrow('엔티티를 찾지 못했습니다.');
  });

  it('IDEA·yEd: 형식이 다르거나 비어 있으면 오류', () => {
    expect(() => importIdeaUml('<graphml/>')).toThrow('IDEA 다이어그램(.uml) 파일이 아닙니다.');
    expect(() => importIdeaUml('<Diagram><nodes/></Diagram>')).toThrow('노드를 찾지 못했습니다.');
    expect(() => importGraphml('<graphml><graph/></graphml>')).toThrow('노드를 찾지 못했습니다.');
  });

  it('yEd: 이름 라벨과 속성 라벨이 따로 있는 엔티티, 점선은 비식별', () => {
    const r = importGraphml(`<graphml xmlns:y="http://www.yworks.com/xml/graphml"><graph>
<node id="n0"><data><y:GenericNode><y:Geometry x="10" y="20"/>
  <y:NodeLabel configuration="com.yworks.entityRelationship.label.name">dept
부서</y:NodeLabel>
  <y:NodeLabel configuration="com.yworks.entityRelationship.label.attributes">id: INT PK</y:NodeLabel>
</y:GenericNode></data></node>
<node id="n1"><data><y:GenericNode>
  <y:NodeLabel configuration="com.yworks.entityRelationship.label.name">emp</y:NodeLabel>
  <y:NodeLabel configuration="com.yworks.entityRelationship.label.attributes">id: INT PK
dept_id: INT FK</y:NodeLabel>
</y:GenericNode></data></node>
<edge source="n0" target="n1"><data><y:PolyLineEdge><y:LineStyle type="dashed"/>
  <y:Arrows source="crows_foot_one" target="crows_foot_many_optional"/></y:PolyLineEdge></data></edge>
<edge source="n0"/>
</graph></graphml>`);
    expect(r.data.entities.map((e) => [e.pName, e.name, e.position])).toEqual([
      ['dept', '부서', { x: 10, y: 20 }],
      ['emp', 'emp', { x: 0, y: 0 }],
    ]);
    expect(r.data.relations).toHaveLength(1);
    expect(r.data.relations[0]).toMatchObject({ identifying: false, cardinality: 'ZERO_OR_MANY' });
    expect(r.data.relations[0]!.mappings).toHaveLength(1);
  });
});

it('erwin: 논리 모델만 있는 파일(이름 속성·논리 타입·Comment·기본값)', () => {
  const r = importErwin(`<ERwin4><Model>
<Entity id="E1" name="CUSTOMER"><EntityProps><Comment>고객</Comment></EntityProps>
  <Attribute id="A1" name="cust_id"><AttributeProps><Logical_Data_Type>INTEGER</Logical_Data_Type><Type>100</Type></AttributeProps></Attribute>
  <Attribute id="A2" name="grade"><AttributeProps><Logical_Data_Type>CHAR(1)</Logical_Data_Type>
    <Null_Option_Type>1</Null_Option_Type><Default_Value>'B'</Default_Value><Comment>등급</Comment></AttributeProps></Attribute>
</Entity>
<Entity id="E2"><EntityProps/></Entity>
<Relationship id="R9"><RelationshipProps><Parent_Entity_Ref>E1</Parent_Entity_Ref></RelationshipProps></Relationship>
<Relationship id="R1"><RelationshipProps><Type>7</Type><Parent_Entity_Ref>E1</Parent_Entity_Ref><Child_Entity_Ref>E2</Child_Entity_Ref></RelationshipProps></Relationship>
</Model></ERwin4>`);
  const [cust, e2] = r.data.entities;
  expect(cust).toMatchObject({ pName: 'CUSTOMER', comment: '고객' });
  expect(
    cust!.columns.map((c) => [c.pName, c.type, c.pk, c.nullable, c.default, c.comment]),
  ).toEqual([
    ['cust_id', 'INTEGER', true, false, '', ''],
    ['grade', 'CHAR(1)', false, false, "'B'", '등급'],
  ]);
  expect(e2!.pName).toBe('E2');
  expect(r.data.relations).toHaveLength(1);
  expect(r.data.relations[0]!.identifying).toBe(false);
});
