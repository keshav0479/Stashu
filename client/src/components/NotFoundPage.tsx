import { Link } from 'react-router-dom';
import { StatePage } from './StatePage';
import { StateArt } from './art';

function NotFoundPage() {
  return (
    <StatePage
      art={<StateArt kind="lost" />}
      title={
        <>
          This page <em>wandered off.</em>
        </>
      }
      actions={
        <Link to="/" className="btn-primary">
          Go home
        </Link>
      }
    >
      <p>The link may be broken, or the page was removed.</p>
    </StatePage>
  );
}

export default NotFoundPage;
