import { describe, expect, it } from 'vitest';
import { isLocalDatabase, parseEmails, readOnlyConnection } from '../server/copy-accounts';

describe('accounts:pull guards', () => {
  it('only writes to a database on this computer', () => {
    expect(isLocalDatabase('postgresql://ellie:pw@localhost:5432/ellie')).toBe(true);
    expect(isLocalDatabase('postgresql://ellie:pw@127.0.0.1:5433/ellie')).toBe(true);
    expect(isLocalDatabase('postgres://ellie:pw@postgres:5432/ellie')).toBe(true);
    expect(isLocalDatabase('postgresql://ellie:pw@10.20.0.3:5432/ellie')).toBe(false);
    expect(isLocalDatabase('postgresql://ellie:pw@localhost/ellie?host=/cloudsql/ellie-app-production:europe-west4:ellie')).toBe(false);
    expect(isLocalDatabase('mysql://localhost/ellie')).toBe(false);
    expect(isLocalDatabase('not a url')).toBe(false);
  });

  it('opens the source read-only, keeping options already there', () => {
    const url = new URL(readOnlyConnection('postgresql://u:p@127.0.0.1:5433/ellie?options=-c%20search_path%3Dpublic'));
    expect(url.searchParams.get('options')).toBe('-c search_path=public -c default_transaction_read_only=on');
    expect(new URL(readOnlyConnection('postgresql://u:p@127.0.0.1:5433/ellie')).searchParams.get('options')).toBe('-c default_transaction_read_only=on');
  });

  it('takes named addresses only', () => {
    expect(parseEmails(' You@Example.com, other@example.com;you@example.com ')).toEqual(['you@example.com', 'other@example.com']);
    expect(parseEmails('')).toEqual([]);
    expect(() => parseEmails('everyone')).toThrow('Not an email address: everyone');
  });
});
