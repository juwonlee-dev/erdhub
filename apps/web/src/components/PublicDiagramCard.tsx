import { Eye } from 'lucide-react';
import { Link } from 'react-router';
import { publicThumbUrl, type PublicDiagram } from '../library';
import { Avatar } from './Avatar';

const dateFmt = new Intl.DateTimeFormat('ko', { dateStyle: 'medium' });

/** 라이브러리·사용자 페이지의 공개 ERD 카드. 태그를 누르면 그 태그로 라이브러리 검색 */
export function PublicDiagramCard({
  d,
  showOwner = true,
}: {
  d: PublicDiagram;
  showOwner?: boolean;
}) {
  const thumb = publicThumbUrl(d);
  return (
    <li className="card diagram-card public-card">
      <Link to={`/d/${d.id}`} className="diagram-link">
        <span className="diagram-thumb" aria-hidden="true">
          {thumb && <img src={thumb} alt="" loading="lazy" />}
        </span>
        <span className="diagram-name">{d.name}</span>
        {d.description && <span className="diagram-desc">{d.description}</span>}
        <span className="diagram-meta">
          엔티티 {d.entityCount}개 · <Eye size={13} aria-label="조회수" /> {d.viewCount} ·{' '}
          {dateFmt.format(new Date(d.updatedAt))}
        </span>
      </Link>
      <div className="public-card-foot">
        {showOwner && (
          <Link to={`/u/${d.owner.publicId}`} className="diagram-owner">
            <Avatar url={d.owner.avatarUrl} name={d.owner.name} size={18} />
            {d.owner.name}
          </Link>
        )}
        {d.tags.length > 0 && (
          <span className="diagram-badges">
            {d.tags.map((tag) => (
              <Link key={tag} to={`/library?tag=${encodeURIComponent(tag)}`} className="badge tag">
                #{tag}
              </Link>
            ))}
          </span>
        )}
      </div>
    </li>
  );
}
