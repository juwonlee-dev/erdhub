import {
  ArrowRight,
  CloudOff,
  FileCode2,
  History,
  LayoutDashboard,
  Shapes,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import editorDark from '../assets/landing-dark.webp';
import editorLight from '../assets/landing-light.webp';
import { useAuth } from '../auth-context';
import { PublicDiagramCard } from '../components/PublicDiagramCard';
import { listLibrary, type PublicDiagram } from '../library';

const FEATURES: [LucideIcon, string, string][] = [
  [
    Users,
    '실시간 공동 편집',
    '여러 사람이 같은 ERD를 동시에 고칩니다. 서로의 커서가 보이고, 댓글과 채팅으로 바로 의논할 수 있습니다.',
  ],
  [
    FileCode2,
    'SQL 가져오기·내보내기',
    'CREATE TABLE 문을 붙여 넣으면 테이블과 관계가 그려집니다. 완성한 ERD는 다시 SQL로 내보냅니다.',
  ],
  [
    LayoutDashboard,
    '자동 정렬',
    '흩어진 테이블을 관계에 맞춰 한 번에 정리합니다. 마음에 들지 않으면 바로 되돌릴 수 있습니다.',
  ],
  [
    History,
    '버전 기록',
    '누가 무엇을 바꿨는지 색으로 비교하고, 필요하면 이전 버전으로 복원합니다.',
  ],
  [
    Shapes,
    'ERD 말고 다른 그림도',
    '시퀀스, 플로우차트, UML, 도형을 같은 화면에 그립니다. 설계와 흐름을 한곳에 둘 수 있습니다.',
  ],
  [
    CloudOff,
    '오프라인에서도 편집',
    '연결이 끊겨도 계속 그릴 수 있습니다. 다시 연결되면 다른 사람의 변경과 합쳐집니다.',
  ],
];

const STEPS: [string, string][] = [
  ['Google로 로그인', '따로 가입할 필요 없이 Google 계정으로 시작합니다.'],
  ['테이블 그리기', '빈 화면에서 시작하거나, 가지고 있는 SQL을 붙여 넣습니다.'],
  ['팀과 공유', '사람을 초대해 함께 고치거나, 링크로 보여 줍니다.'],
];

const FAQ: [string, ReactNode][] = [
  [
    '로그인하지 않고 써 볼 수 있나요?',
    <>
      <Link to="/editor">체험용 편집기</Link>에서 엔티티 10개까지 바로 그려 볼 수 있습니다. 이때
      그린 내용은 지금 쓰는 브라우저에만 저장되고, 내보내기와 공유, 공동 편집은 로그인해야 쓸 수
      있습니다.
    </>,
  ],
  [
    '내가 만든 ERD가 다른 사람에게 보이나요?',
    '아니요. 처음에는 나만 볼 수 있습니다. 사람을 초대하거나 공개 범위를 바꿨을 때만 다른 사람이 볼 수 있습니다.',
  ],
  [
    '어떤 데이터베이스를 지원하나요?',
    'MySQL(MariaDB), PostgreSQL, Oracle, SQL Server, SQLite의 SQL을 가져오고 내보낼 수 있습니다.',
  ],
  [
    '다른 도구에서 만든 ERD를 옮길 수 있나요?',
    'erwin, draw.io, yEd, Mermaid, PlantUML, Graphviz 파일을 가져올 수 있습니다. 도구마다 담긴 정보가 달라서 일부는 옮겨지지 않을 수 있습니다.',
  ],
];

const FREE_NOW = (
  <>
    네. 지금은 모든 기능을 무료로 쓸 수 있습니다. ERD를 많이 만들거나 팀으로 쓰는 분을 위한 유료
    요금제를 준비하고 있습니다. <Link to="/pricing">요금제 보기</Link>
  </>
);
const FREE_PLAN = (
  <>
    네. 무료 요금제로 기간 제한 없이 쓸 수 있습니다. ERD를 많이 만들거나 팀으로 쓰는 분을 위한 유료
    요금제도 있습니다. <Link to="/pricing">요금제 비교하기</Link>
  </>
);

/** 로그인하지 않은 사람이 보는 첫 화면: 서비스 소개 */
export function LandingPage() {
  const { billing } = useAuth();
  const faq: typeof FAQ = [['무료인가요?', billing ? FREE_PLAN : FREE_NOW], ...FAQ];
  const [popular, setPopular] = useState<PublicDiagram[]>([]);

  // 공개 ERD가 없거나 불러오지 못하면 그 부분만 숨긴다
  useEffect(() => {
    let alive = true;
    listLibrary({ sort: 'popular' })
      .then((r) => alive && setPopular(r.items.slice(0, 6)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  return (
    <main className="landing">
      <section className="landing-hero">
        <h1>데이터베이스 설계, 브라우저에서 함께 그리세요</h1>
        <p className="landing-lead">
          테이블과 관계를 그리면 팀원 화면에도 바로 나타납니다. 가지고 있는 SQL을 ERD로 바꾸고,
          완성한 설계는 다시 SQL로 내보내세요.
        </p>
        <div className="landing-actions">
          <Link to="/login" className="btn btn-primary btn-lg">
            무료로 시작하기
          </Link>
          <Link to="/editor" className="btn btn-lg">
            로그인 없이 체험하기
          </Link>
        </div>
        <div className="landing-shot">
          {/* 테마에 맞는 한 장만 보인다. 숨은 쪽은 lazy라 내려받지 않는다 */}
          {(
            [
              ['light', editorLight],
              ['dark', editorDark],
            ] as const
          ).map(([theme, src]) => (
            <img
              key={theme}
              className={`on-${theme}`}
              src={src}
              width={1920}
              height={1140}
              loading="lazy"
              alt="ERDHub 편집기에서 두 사람이 쇼핑몰 주문 ERD를 함께 고치는 화면"
            />
          ))}
        </div>
      </section>

      <section className="landing-section">
        <h2>설계에 필요한 기능</h2>
        <ul className="landing-features">
          {FEATURES.map(([Icon, title, desc]) => (
            <li key={title}>
              <Icon size={22} aria-hidden="true" />
              <h3>{title}</h3>
              <p>{desc}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="landing-section landing-ai">
        <div>
          <h2>AI에게 ERD를 맡겨 보세요</h2>
          <p>
            Claude, Codex, Cursor 같은 AI 도구를 ERDHub에 연결하면 말로 부탁해서 ERD를 만들고 고칠
            수 있습니다. AI가 바꾼 내용은 열어 둔 화면에 바로 나타나고, 히스토리에도 남습니다.
          </p>
          <Link to="/settings/ai" className="landing-more">
            AI 연결 방법 보기 <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
        <ul className="landing-prompts" aria-label="부탁 예시">
          <li>쇼핑몰 주문 시스템 ERD를 만들어 줘</li>
          <li>회원 테이블에 휴대폰 번호 컬럼을 추가해 줘</li>
          <li>이 ERD를 PostgreSQL용 SQL로 뽑아 줘</li>
        </ul>
      </section>

      <section className="landing-section">
        <h2>이렇게 시작합니다</h2>
        <ol className="landing-steps">
          {STEPS.map(([title, desc]) => (
            <li key={title}>
              <h3>{title}</h3>
              <p>{desc}</p>
            </li>
          ))}
        </ol>
      </section>

      {popular.length > 0 && (
        <section className="landing-section">
          <div className="landing-head">
            <h2>인기 공개 ERD</h2>
            <Link to="/library" className="landing-more">
              라이브러리 전체 보기 <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
          <ul className="diagram-grid">
            {popular.map((d) => (
              <PublicDiagramCard key={d.id} d={d} />
            ))}
          </ul>
        </section>
      )}

      <section className="landing-section landing-faq">
        <h2>자주 묻는 질문</h2>
        <div>
          {faq.map(([q, a]) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="landing-section landing-end">
        <h2>첫 ERD를 그려 보세요</h2>
        <Link to="/login" className="btn btn-primary btn-lg">
          무료로 시작하기
        </Link>
      </section>
    </main>
  );
}
