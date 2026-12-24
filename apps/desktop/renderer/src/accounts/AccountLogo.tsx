import { engineName } from '../bots/engineNames';
import { ACCOUNT_LOGOS, accountLetters } from './logos';

/** The company's own mark for an engine, or its letters where no mark is bundled. */
export function AccountLogo({ engine }: { engine: string }) {
  const logo = ACCOUNT_LOGOS[engine];
  return (
    <span className="account-logo" aria-hidden="true">
      {logo ? (
        <svg viewBox="0 0 24 24" focusable="false">
          <path d={logo.path} />
        </svg>
      ) : (
        accountLetters(engineName(engine))
      )}
    </span>
  );
}
