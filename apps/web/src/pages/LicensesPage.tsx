import { useEffect, useState } from 'react';
import { Page } from '../components/Layout';
import type { LicenseEntry } from '../licenses';

/** 화면에 쓰인 오픈소스의 저작권 표시와 라이선스 전문 */
export function LicensesPage() {
  const [list, setList] = useState<LicenseEntry[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    window.scrollTo(0, 0);
    // 전문이 커서 이 화면을 열 때만 내려받는다
    import('virtual:licenses').then(
      (m) => setList(m.default),
      () => setFailed(true),
    );
  }, []);

  return (
    <Page>
      <article className="legal">
        <h1>오픈소스 라이선스</h1>
        <p>
          ERDHub는 아래 오픈소스 소프트웨어를 사용합니다. 만든 분들께 감사드립니다. 이름을 누르면
          저작권 표시와 라이선스 전문을 볼 수 있고, 소스 코드는 각 항목의 저장소에서 받을 수
          있습니다.
        </p>
        {failed && (
          <p className="alert alert-error" role="alert">
            목록을 불러오지 못했습니다. 새로고침해 주세요.
          </p>
        )}
        {!list && !failed && <p className="hint">불러오는 중…</p>}
        {list && (
          <>
            <p className="hint">모두 {list.length}개</p>
            <ul className="license-list">
              {list.map((l) => (
                <li key={`${l.name}@${l.version}`}>
                  <details>
                    <summary>
                      <strong>{l.name}</strong> {l.version}
                      <span className="license-kind">{l.license}</span>
                    </summary>
                    {l.url && (
                      <p>
                        소스 코드:{' '}
                        <a href={l.url} target="_blank" rel="noopener noreferrer">
                          {l.url}
                        </a>
                      </p>
                    )}
                    <pre>
                      {l.text ||
                        `${l.author ? `Copyright (c) ${l.author}\n\n` : ''}${l.license} 라이선스로 배포됩니다. 패키지에 전문 파일이 들어 있지 않아 저장소의 표기를 따릅니다.`}
                    </pre>
                  </details>
                </li>
              ))}
            </ul>
          </>
        )}
      </article>
    </Page>
  );
}
