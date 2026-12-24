/** Who answers in a room: a mention, else the member whose own words fit the message, else its owner. */
import { describe, expect, it } from 'vitest';
import { routeRoom, routeRoomMessage } from '../../src/rooms/mentions.js';
import { pickMember } from '../../src/rooms/pick-member.js';

const lead = { botId: 'lead', name: 'General', description: 'Keeps the plan and answers the person.', rolePrompt: 'You are the lead of this team.' };
const writer = { botId: 'writer', name: 'Writer', description: 'Writes blog posts and letters.', rolePrompt: 'You write clear text for the website. Ask about the tone.' };
const ledger = { botId: 'ledger', name: 'Accounts', description: 'Invoices, receipts and tax.', rolePrompt: 'You check every invoice against the bank statement.' };
const members = [lead, writer, ledger];
const best = { members, leadBotId: 'lead', pick: 'best' as const };

describe('pickMember', () => {
  it('the words that decided are given', () => {
    expect(pickMember('Please check this invoice against my bank statement', members)).toEqual({ botId: 'ledger', words: ['check', 'invoice', 'bank', 'statement'] });
    expect(pickMember('I need a letter and two posts for the blog', members)).toEqual({ botId: 'writer', words: ['letter', 'posts', 'blog'] });
  });

  it('one weak word goes to the owner', () => {
    expect(pickMember('Is the invoice late?', members)).toBeNull();
    expect(pickMember('Invoice, invoice, invoices!', members)).toBeNull();
    expect(pickMember('What about this and that for the person?', members)).toBeNull();
    expect(pickMember('', members)).toBeNull();
  });

  it('a tie goes to the owner', () => {
    expect(pickMember('Write a letter about the tax receipts', members)).toBeNull();
    expect(pickMember('blog posts', [])).toBeNull();
  });
});

describe('routeRoom', () => {
  it('a mention wins', () => {
    const text = '@Writer check this invoice against the bank statement';
    expect(routeRoom(text, best)).toEqual({ botIds: ['writer'], why: null });
  });

  it('the best member answers and the reply can say why', () => {
    const text = 'Check this invoice against the bank statement';
    expect(routeRoom(text, best)).toEqual({ botIds: ['ledger'], why: { code: 'room_match', detail: 'check, invoice, bank, statement' } });
    expect(routeRoomMessage(text, best)).toEqual(['ledger']);
  });

  it('says nothing when the owner would have answered anyway', () => {
    expect(routeRoom('Check this invoice', { ...best, leadBotId: 'ledger' })).toEqual({ botIds: ['ledger'], why: null });
  });

  it('old rooms keep the lead', () => {
    const text = 'Check this invoice against the bank statement';
    expect(routeRoom(text, { members, leadBotId: 'lead' })).toEqual({ botIds: ['lead'], why: null });
    expect(routeRoom(text, { ...best, pick: 'lead' })).toEqual({ botIds: ['lead'], why: null });
  });

  it('a link or a code block in the message decides nothing', () => {
    const text = 'Look at https://example.com/invoice/bank/statement\n```\ninvoice bank statement\n```';
    expect(routeRoom(text, best).botIds).toEqual(['lead']);
  });
});
