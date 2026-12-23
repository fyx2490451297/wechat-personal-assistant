import {receiptFlow} from './actions.mjs';
import {conversations} from './conversation.mjs';
import {createContext} from './context.mjs';

// Separate gateway and model registrations share the same verified session context.
const context=createContext();
export const sessionState={
  context,
  receipt:receiptFlow(context.receipts),
  begin:conversations(Date.now,context)
};
