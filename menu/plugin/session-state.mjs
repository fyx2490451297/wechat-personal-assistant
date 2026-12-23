import {receiptFlow} from './actions.mjs';
import {conversations} from './conversation.mjs';

// Gateway hooks and agent tools can be registered separately in the same process.
// All entries are scoped by the verified per-account direct session, with TTLs.
export const sessionState={
  receipt:receiptFlow(),
  begin:conversations(),
  turns:new Map(),
  traces:new Map()
};
