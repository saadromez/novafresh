import React, { useState, useEffect } from 'react';
import { CreditCard, AlertTriangle, UserPlus, Eye, Trash2, X, ChevronDown, ChevronRight, FileText, RefreshCw } from 'lucide-react';

export default function CreditMgmtView({ currentUser }: any) {
  const [accounts, setAccounts] = useState<any[]>([])
  const [customers, setCustomers] = useState<any[]>([])
  const [showAdd, setShowAdd] = useState(false)
  const [newAccount, setNewAccount] = useState({ customer_id: '', credit_limit: 0 })
  const [showSettle, setShowSettle] = useState<any>(null)
  const [settleAmount, setSettleAmount] = useState('')
  const [detailAccount, setDetailAccount] = useState<any>(null)
  const [detailTxs, setDetailTxs] = useState<any[]>([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [expandedTxIds, setExpandedTxIds] = useState<Record<string, boolean>>({})

  useEffect(() => {
    loadData()
    // @ts-ignore
    const offSync = window.db?.on?.('sync-data-updated', () => loadData());
    // @ts-ignore
    const offDel = window.db?.on?.('invoice-deleted', () => loadData());
    // @ts-ignore
    const offUpd = window.db?.on?.('invoice-updated', () => loadData());
    return () => {
      if (typeof offSync === 'function') offSync();
      if (typeof offDel === 'function') offDel();
      if (typeof offUpd === 'function') offUpd();
    };
  }, [])

  const loadData = async () => {
    // @ts-ignore
    const accts = await window.db.invoke('get-credit-accounts')
    // @ts-ignore
    const custs = await window.db.getCustomers()
    setAccounts(accts || [])
    setCustomers(custs || [])
  }

  const openAccountDetails = async (acct: any) => {
    setDetailAccount(acct)
    setDetailLoading(true)
    setExpandedTxIds({})
    try {
      // @ts-ignore
      const res = await window.db.invoke('get-credit-account-details', { account_id: acct.id })
      if (res) {
        setDetailAccount(res.account || acct)
        setDetailTxs(res.transactions || [])
        const autoExpand: Record<string, boolean> = {}
        ;(res.transactions || []).forEach((tx: any) => {
          if (tx.invoice && tx.invoice.items?.length > 0) {
            autoExpand[String(tx.id)] = true
          }
        })
        setExpandedTxIds(autoExpand)
      }
    } catch (err: any) {
      alert('Failed to load credit details: ' + (err?.message || err))
    } finally {
      setDetailLoading(false)
    }
  }

  const handleDeleteTransaction = async (tx: any) => {
    if (typeof tx.id !== 'number') return
    const label = tx.invoice_deleted ? 'orphaned credit charge (invoice was deleted)' : `${tx.type} transaction`
    if (!confirm(`Remove this ${label} of Rs. ${Number(tx.amount || 0).toLocaleString()} and adjust the account balance?`)) return
    try {
      // @ts-ignore
      await window.db.invoke('delete-credit-transaction', { transaction_id: tx.id })
      await loadData()
      if (detailAccount) await openAccountDetails(detailAccount)
    } catch (err: any) {
      alert('Error removing credit transaction: ' + (err?.message || err))
    }
  }

  const handleResetOrAdjustBalance = async () => {
    if (!detailAccount) return
    const input = prompt(`Enter corrected outstanding balance for ${detailAccount.customer_name} (Rs.):`, String(detailAccount.balance ?? 0))
    if (input === null) return
    const val = Number(input)
    if (Number.isNaN(val) || val < 0) return alert('Please enter a valid non-negative number.')
    try {
      // @ts-ignore
      await window.db.invoke('adjust-credit-balance', { account_id: detailAccount.id, new_balance: val })
      await loadData()
      await openAccountDetails(detailAccount)
    } catch (err: any) {
      alert('Error adjusting balance: ' + (err?.message || err))
    }
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newAccount.customer_id) return alert('Select customer')
    try {
      // @ts-ignore
      await window.db.invoke('create-credit-account', { customer_id: Number(newAccount.customer_id), credit_limit: Number(newAccount.credit_limit) })
      setShowAdd(false)
      loadData()
    } catch (e: any) {
      alert(e.message)
    }
  }

  const handleSettle = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!settleAmount || Number(settleAmount) <= 0) return
    // @ts-ignore
    await window.db.invoke('settle-credit', { account_id: showSettle.id, amount: Number(settleAmount), notes: 'Manual Settlement' })
    setShowSettle(null)
    setSettleAmount('')
    loadData()
  }

  const totalReceivables = accounts.reduce((a, b) => a + Number(b.balance || 0), 0)
  const riskyAccounts = accounts.filter(a => Number(a.balance || 0) > 0 && Number(a.balance || 0) >= Number(a.credit_limit || 0) * 0.9)

  return (
    <div className="bg-white p-8 rounded-3xl shadow-sm border border-gray-100 h-full flex flex-col">
      <div className="flex justify-between items-center mb-6 shrink-0">
        <div>
          <h2 className="text-xl font-bold text-brand-dark">Credit & Receivables</h2>
          <p className="text-sm text-gray-500">Track outstanding customer balances, view linked invoices/items, and settle debts.</p>
        </div>
        <button onClick={() => setShowAdd(true)} className="bg-brand-primary text-white px-5 py-2.5 rounded-full font-bold flex items-center hover:bg-brand-secondary transition-colors">
          <UserPlus size={18} className="mr-2" /> New Credit Account
        </button>
      </div>

      <div className="grid grid-cols-4 gap-6 mb-6 shrink-0">
        <div className="col-span-1 p-6 bg-red-50 border border-red-100 rounded-3xl">
          <p className="text-red-700 font-bold text-xs uppercase tracking-wider mb-2">Total Receivables</p>
          <p className="text-3xl font-black text-red-900">Rs. {totalReceivables.toLocaleString()}</p>
        </div>
        <div className="col-span-3 p-6 bg-gray-50 border border-gray-200 rounded-3xl flex items-center justify-between">
          <div>
            <h3 className="font-bold text-brand-dark mb-1 flex items-center"><AlertTriangle size={16} className={`mr-2 ${riskyAccounts.length > 0 ? 'text-red-500' : 'text-amber-500'}`}/> Credit Risk Warning</h3>
            <p className="text-sm text-gray-500">
              {riskyAccounts.length > 0 ? `You have ${riskyAccounts.length} accounts near or over their credit limit.` : 'You currently have no risky accounts.'}
            </p>
          </div>
          <button onClick={loadData} className="px-4 py-2 rounded-xl text-xs font-bold text-gray-600 bg-white border border-gray-200 hover:bg-gray-100 flex items-center gap-1.5">
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {showAdd && (
        <div className="mb-6 p-6 bg-gray-50 border border-gray-200 rounded-2xl shrink-0">
          <h3 className="font-bold text-brand-dark mb-4 text-sm">Create Credit Account</h3>
          <form onSubmit={handleCreate} className="grid grid-cols-3 gap-4">
            <div className="col-span-1">
              <label className="block text-xs font-bold text-gray-600 mb-1">Customer</label>
              <select className="w-full border border-gray-200 rounded-xl px-3 py-2 outline-none focus:border-brand-primary bg-white" value={newAccount.customer_id} onChange={e => setNewAccount({...newAccount, customer_id: e.target.value})} required>
                <option value="">Select...</option>
                {customers.map(c => <option key={c.id} value={c.id}>{c.name} ({c.phone})</option>)}
              </select>
            </div>
            <div className="col-span-1">
              <label className="block text-xs font-bold text-gray-600 mb-1">Credit Limit (Rs)</label>
              <input type="number" className="w-full border border-gray-200 rounded-xl px-3 py-2 outline-none focus:border-brand-primary bg-white" value={newAccount.credit_limit || ''} onChange={e => setNewAccount({...newAccount, credit_limit: Number(e.target.value)})} required />
            </div>
            <div className="col-span-1 flex items-end justify-end space-x-2">
              <button type="button" onClick={() => setShowAdd(false)} className="px-4 py-2 rounded-xl font-bold text-gray-500 bg-white border border-gray-200">Cancel</button>
              <button type="submit" className="px-4 py-2 rounded-xl font-bold text-white bg-brand-primary">Create Account</button>
            </div>
          </form>
        </div>
      )}

      {showSettle && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-8 max-w-md w-full shadow-2xl">
            <h3 className="text-xl font-bold text-brand-dark mb-2">Settle Balance</h3>
            <p className="text-sm text-gray-500 mb-6">Receive payment for {showSettle.customer_name}. Outstanding: Rs. {showSettle.balance}</p>
            <form onSubmit={handleSettle}>
              <div className="mb-6">
                <label className="block text-sm font-bold text-gray-700 mb-2">Amount Received (Rs.)</label>
                <input type="number" className="w-full border-2 border-brand-primary/20 rounded-xl px-4 py-3 outline-none focus:border-brand-primary text-xl font-black text-brand-dark bg-gray-50" value={settleAmount} onChange={e => setSettleAmount(e.target.value)} required autoFocus />
              </div>
              <div className="flex space-x-3">
                <button type="button" onClick={() => setShowSettle(null)} className="flex-1 px-4 py-3 rounded-xl font-bold text-gray-500 bg-gray-100">Cancel</button>
                <button type="submit" className="flex-1 px-4 py-3 rounded-xl font-bold text-white bg-emerald-600 shadow-lg shadow-emerald-600/30">Confirm Settlement</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {detailAccount && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="p-6 border-b border-gray-100 flex items-center justify-between bg-gray-50/70">
              <div>
                <h3 className="text-xl font-bold text-brand-dark flex items-center gap-2">
                  <FileText size={20} className="text-brand-primary" />
                  {detailAccount.customer_name} — Credit History
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Phone: {detailAccount.phone || 'N/A'} · Credit Limit: Rs. {Number(detailAccount.credit_limit || 0).toLocaleString()}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <div className="text-right">
                  <p className="text-[10px] font-bold uppercase text-gray-400">Outstanding</p>
                  <p className="text-xl font-black text-red-600">Rs. {Number(detailAccount.balance || 0).toLocaleString()}</p>
                </div>
                <button onClick={handleResetOrAdjustBalance} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100" title="Manually fix/reconcile balance">
                  Adjust Balance
                </button>
                <button onClick={() => setDetailAccount(null)} className="p-2 rounded-full hover:bg-gray-200 text-gray-500">
                  <X size={20} />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto flex-1 space-y-3">
              {detailLoading ? (
                <p className="text-center py-8 text-sm text-gray-500">Loading credit invoices and items...</p>
              ) : detailTxs.length === 0 ? (
                <div className="text-center py-10 text-gray-400">
                  <FileText size={40} className="mx-auto mb-2 opacity-30" />
                  <p className="text-sm font-medium text-gray-500">No linked credit invoices or transactions found.</p>
                  {Number(detailAccount.balance || 0) > 0 && (
                    <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 inline-block px-3 py-1.5 rounded-lg mt-3">
                      This balance may be left over from a previously deleted invoice. Use <strong>Adjust Balance</strong> above to reset it.
                    </p>
                  )}
                </div>
              ) : (
                detailTxs.map((tx: any) => {
                  const key = String(tx.id)
                  const isCharge = String(tx.type || '').toUpperCase() === 'CHARGE'
                  const isExpanded = !!expandedTxIds[key]
                  const hasItems = tx.invoice && Array.isArray(tx.invoice.items) && tx.invoice.items.length > 0
                  return (
                    <div key={key} className={`border rounded-2xl overflow-hidden ${tx.invoice_deleted ? 'border-rose-200 bg-rose-50/40' : 'border-gray-200 bg-white'}`}>
                      <div className="p-4 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {hasItems ? (
                            <button
                              onClick={() => setExpandedTxIds(prev => ({ ...prev, [key]: !prev[key] }))}
                              className="p-1 rounded-lg hover:bg-gray-100 text-gray-500"
                              title="Show/Hide items"
                            >
                              {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                            </button>
                          ) : (
                            <span className="w-6" />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${isCharge ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'}`}>
                                {tx.type}
                              </span>
                              <span className="font-bold text-sm text-brand-dark truncate">
                                {tx.invoice ? tx.invoice.invoice_no : (tx.notes || `TX-${tx.id}`)}
                              </span>
                              {tx.invoice_deleted && (
                                <span className="text-[10px] font-bold bg-rose-100 text-rose-700 border border-rose-200 px-2 py-0.5 rounded-full">
                                  Invoice Deleted
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-gray-500 mt-0.5">
                              {tx.invoice?.created_at || tx.created_at || ''}
                              {tx.invoice?.cashier ? ` · Cashier: ${tx.invoice.cashier}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <span className={`font-black text-base ${isCharge ? 'text-red-700' : 'text-emerald-700'}`}>
                            {isCharge ? '+' : '-'}Rs. {Number(tx.amount || 0).toLocaleString()}
                          </span>
                          {typeof tx.id === 'number' && (
                            <button
                              onClick={() => handleDeleteTransaction(tx)}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors ${tx.invoice_deleted ? 'bg-rose-600 text-white hover:bg-rose-700' : 'bg-gray-100 text-gray-600 hover:bg-rose-50 hover:text-rose-600'}`}
                              title="Remove transaction and adjust balance"
                            >
                              <Trash2 size={13} />
                              {tx.invoice_deleted ? 'Remove & Fix' : ''}
                            </button>
                          )}
                        </div>
                      </div>

                      {isExpanded && hasItems && (
                        <div className="border-t border-gray-100 bg-gray-50/70 px-6 py-3">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="text-gray-400 border-b border-gray-200">
                                <th className="py-1.5 text-left font-bold">Item</th>
                                <th className="py-1.5 text-right font-bold">Qty</th>
                                <th className="py-1.5 text-right font-bold">Price</th>
                                <th className="py-1.5 text-right font-bold">Total</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                              {tx.invoice.items.map((it: any, idx: number) => {
                                const qty = Number(it.quantity || it.qty || 1)
                                const price = Number(it.price || it.unitPrice || 0)
                                const disc = Number(it.discount || 0)
                                const lineTotal = Number(it.total !== undefined ? it.total : (qty * price - disc))
                                return (
                                  <tr key={idx}>
                                    <td className="py-1.5 font-medium text-gray-800">{it.name || it.product_name || 'Item'}</td>
                                    <td className="py-1.5 text-right text-gray-600">{qty} {it.unit || ''}</td>
                                    <td className="py-1.5 text-right text-gray-600">Rs. {price.toLocaleString()}</td>
                                    <td className="py-1.5 text-right font-bold text-gray-900">Rs. {lineTotal.toLocaleString()}</td>
                                  </tr>
                                )
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-auto border border-gray-100 rounded-2xl bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-gray-50 sticky top-0 shadow-sm z-10">
            <tr>
              <th className="p-4 font-bold text-gray-500 border-b border-gray-100">Customer Name</th>
              <th className="p-4 font-bold text-gray-500 border-b border-gray-100">Contact</th>
              <th className="p-4 font-bold text-gray-500 border-b border-gray-100">Credit Limit</th>
              <th className="p-4 font-bold text-gray-500 border-b border-gray-100 text-right">Outstanding Balance</th>
              <th className="p-4 font-bold text-gray-500 border-b border-gray-100 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {accounts.length === 0 ? (
              <tr>
                <td colSpan={5} className="text-center py-12">
                  <CreditCard size={48} className="mx-auto mb-3 opacity-20 text-gray-400" />
                  <p className="font-medium text-gray-500">No active credit accounts found.</p>
                </td>
              </tr>
            ) : (
              accounts.map((a: any) => (
                <tr key={a.id} className="hover:bg-gray-50/50 cursor-pointer" onClick={() => openAccountDetails(a)}>
                  <td className="p-4 font-bold text-brand-dark">{a.customer_name}</td>
                  <td className="p-4 text-gray-500">{a.phone}</td>
                  <td className="p-4 text-gray-500 font-medium">Rs. {a.credit_limit}</td>
                  <td className="p-4 text-right">
                    <span className={`font-black text-lg ${a.balance > 0 && a.balance >= a.credit_limit * 0.9 ? 'text-red-600' : 'text-brand-dark'}`}>Rs. {Number(a.balance || 0).toLocaleString()}</span>
                  </td>
                  <td className="p-4 text-right space-x-2" onClick={e => e.stopPropagation()}>
                    <button onClick={() => openAccountDetails(a)} className="px-3 py-1.5 bg-blue-50 text-blue-700 font-bold rounded-lg hover:bg-blue-100 transition-colors inline-flex items-center gap-1">
                      <Eye size={14} /> View Invoices
                    </button>
                    <button onClick={() => setShowSettle(a)} disabled={a.balance <= 0} className="px-4 py-1.5 bg-brand-primary/10 text-brand-primary font-bold rounded-lg hover:bg-brand-primary hover:text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                      Settle
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}