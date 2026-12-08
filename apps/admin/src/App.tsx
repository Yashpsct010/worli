import { useCallback, useEffect, useState } from 'react';
import { adminFetch, API_BASE, formatRupees, getAdminToken, setAdminToken } from './api';

type Tab = 'OVERVIEW' | 'DEMAND' | 'PRODUCTS' | 'CUSTOMERS' | 'RIDERS' | 'OFFERS' | 'COMPLAINTS' | 'SETTINGS';

export default function App() {
  const [authed, setAuthed] = useState(Boolean(getAdminToken()));
  const [phone, setPhone] = useState('9900000001');
  const [otp, setOtp] = useState('123456');
  const [tab, setTab] = useState<Tab>('OVERVIEW');
  const [error, setError] = useState('');

  const [dashboard, setDashboard] = useState<any>(null);
  const [routesToday, setRoutesToday] = useState<any[]>([]);
  const [demand, setDemand] = useState<any>(null);
  const [products, setProducts] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [riders, setRiders] = useState<any[]>([]);
  const [offers, setOffers] = useState<any[]>([]);
  const [complaints, setComplaints] = useState<any[]>([]);
  const [settings, setSettings] = useState({ orderCutoffTime: '20:00', riderLockoutTime: '07:00' });

  // Create Forms
  const [newProd, setNewProd] = useState({ name: '', unit: '500 ml', priceRupees: '60' });
  const [newRider, setNewRider] = useState({ name: '', phone: '' });
  const [assignForm, setAssignForm] = useState({ riderId: '', customerId: '', routeOrder: '1' });
  const [newOffer, setNewOffer] = useState({
    title: '',
    description: '',
    type: 'RECHARGE_BONUS',
    valueRupees: '100',
    minRechargeRupees: '2000',
    eligibility: 'ALL',
    startDate: '2026-01-01',
    endDate: '2027-12-31',
    maxUsesPerUser: '1',
  });

  // Modals (replacing window.prompt)
  const [editProduct, setEditProduct] = useState<any>(null);
  const [walletModal, setWalletModal] = useState<{ customer: any; amountRupees: string; direction: 'IN' | 'OUT'; reason: string } | null>(null);
  const [editOffer, setEditOffer] = useState<any>(null);
  const [resolveModal, setResolveModal] = useState<{ complaint: any; refundRupees: string; adminNote: string } | null>(null);

  const loadData = useCallback(async () => {
    if (!authed) return;
    try {
      const [dash, rts, dem, prods, custs, rds, offs, comps, sets] = await Promise.all([
        adminFetch('/admin/dashboard'),
        adminFetch<{ routes: any[] }>('/admin/routes/today'),
        adminFetch('/admin/demand/tomorrow'),
        adminFetch<{ products: any[] }>('/admin/products'),
        adminFetch<{ customers: any[] }>('/admin/customers'),
        adminFetch<{ riders: any[] }>('/admin/riders'),
        adminFetch<{ offers: any[] }>('/admin/offers'),
        adminFetch<{ complaints: any[] }>('/admin/complaints'),
        adminFetch<{ settings: any }>('/admin/settings'),
      ]);
      setDashboard(dash);
      setRoutesToday(rts.routes);
      setDemand(dem);
      setProducts(prods.products);
      setCustomers(custs.customers);
      setRiders(rds.riders);
      setOffers(offs.offers);
      setComplaints(comps.complaints);
      setSettings(sets.settings);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin data');
    }
  }, [authed]);

  useEffect(() => {
    loadData();
    const timer = setInterval(loadData, 15000);
    return () => clearInterval(timer);
  }, [loadData]);

  const handleLogin = async () => {
    try {
      const res = await adminFetch<{ token: string; user: { role: string } }>('/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ phone, otp }),
      });
      if (res.user.role !== 'ADMIN') {
        setError('This account is not an ADMIN.');
        return;
      }
      setAdminToken(res.token);
      setAuthed(true);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    }
  };

  if (!authed) {
    return (
      <div style={{ maxWidth: 400, margin: '90px auto' }} className="card">
        <h2 style={{ marginTop: 0, color: '#14532d' }}>Worli Dairy — Ops Console</h2>
        <p style={{ fontSize: 13, color: '#64748b' }}>Test Admin: 9900000001 / OTP: 123456</p>
        {error && <p style={{ color: '#dc2626', fontSize: 13 }}>{error}</p>}
        <div className="form-col">
          <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone" />
          <input className="input" value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="OTP" />
          <button className="btn" onClick={handleLogin}>Sign In</button>
        </div>
      </div>
    );
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <div>
            Worli Dairy
            <span className="brand-sub">Operations Console</span>
          </div>
        </div>
        {(['OVERVIEW', 'DEMAND', 'PRODUCTS', 'CUSTOMERS', 'RIDERS', 'OFFERS', 'COMPLAINTS', 'SETTINGS'] as Tab[]).map(
          (t) => (
            <button key={t} className={`nav-btn ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>
              {t}
            </button>
          )
        )}
        <button
          className="nav-btn"
          style={{ marginTop: 'auto', color: '#fca5a5' }}
          onClick={() => {
            setAdminToken(null);
            setAuthed(false);
          }}
        >
          Sign Out
        </button>
      </aside>

      <main className="main">
        {error && <div className="card" style={{ color: '#dc2626' }}>{error}</div>}

        {tab === 'OVERVIEW' && dashboard && (
          <div>
            <h1 className="page-title">Today&apos;s Operations ({dashboard.todayIST})</h1>
            <div className="kpi-grid">
              <div className="card">
                <div className="kpi-label">Pending Stops (Before 7 AM)</div>
                <div className="kpi-val" style={{ color: '#14532d' }}>{dashboard.pendingCount}</div>
              </div>
              <div className="card">
                <div className="kpi-label">Delivered</div>
                <div className="kpi-val" style={{ color: '#16a34a' }}>{dashboard.deliveredCount}</div>
              </div>
              <div className="card">
                <div className="kpi-label">Not Delivered Rate</div>
                <div className="kpi-val" style={{ color: '#dc2626' }}>{dashboard.notDeliveredRate}%</div>
              </div>
              <div className="card">
                <div className="kpi-label">Today&apos;s Revenue</div>
                <div className="kpi-val">{formatRupees(dashboard.todayRevenuePaise)}</div>
              </div>
            </div>

            <div className="card">
              <h3>Live Route Progress</h3>
              <table>
                <thead>
                  <tr>
                    <th>Rider</th>
                    <th>Delivered</th>
                    <th>Pending</th>
                    <th>Not Delivered</th>
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {routesToday.map((r) => (
                    <tr key={r.rider.id}>
                      <td><strong>{r.rider.name}</strong> ({r.rider.phone})</td>
                      <td><span className="badge badge-green">{r.deliveredCount}</span></td>
                      <td><span className="badge badge-amber">{r.pendingCount}</span></td>
                      <td><span className="badge badge-red">{r.notDeliveredCount}</span></td>
                      <td>{r.totalCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'DEMAND' && demand && (
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
              <div>
                <h2 style={{ margin: '0 0 6px' }}>Tomorrow&apos;s Demand Sheet ({demand.dateIST})</h2>
                <span className={`badge ${demand.isLocked ? 'badge-red' : 'badge-green'}`}>
                  {demand.isLocked ? `LOCKED (Past ${demand.cutoffTime} IST)` : `OPEN (Locks at ${demand.cutoffTime} IST)`}
                </span>
              </div>
              <button
                className="btn-outline"
                onClick={async () => {
                  const res = await fetch(`${API_BASE}/admin/demand/tomorrow?format=csv`, {
                    headers: { Authorization: `Bearer ${getAdminToken()}` },
                  });
                  const csv = await res.text();
                  const blob = new Blob([csv], { type: 'text/csv' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `demand-${demand.dateIST}.csv`;
                  a.click();
                }}
              >
                Export CSV
              </button>
            </div>
            <table>
              <thead>
                <tr><th>Product</th><th>Unit</th><th>Total Quantity</th><th>Value</th></tr>
              </thead>
              <tbody>
                {demand.demand.map((d: any) => (
                  <tr key={d.productId}>
                    <td><strong>{d.name}</strong></td>
                    <td>{d.unit}</td>
                    <td><strong>{d.totalQuantity}</strong></td>
                    <td>{formatRupees(d.totalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'PRODUCTS' && (
          <div>
            <div className="card">
              <h3>Add Product</h3>
              <div className="row">
                <input className="input" placeholder="Name" value={newProd.name} onChange={(e) => setNewProd({ ...newProd, name: e.target.value })} />
                <input className="input" placeholder="Unit (e.g. 500 ml)" value={newProd.unit} onChange={(e) => setNewProd({ ...newProd, unit: e.target.value })} />
                <input className="input" placeholder="Price (₹)" value={newProd.priceRupees} onChange={(e) => setNewProd({ ...newProd, priceRupees: e.target.value })} />
                <button
                  className="btn"
                  onClick={async () => {
                    await adminFetch('/admin/products', {
                      method: 'POST',
                      body: JSON.stringify({
                        name: newProd.name,
                        unit: newProd.unit,
                        pricePaise: Math.round(Number(newProd.priceRupees) * 100),
                      }),
                    });
                    setNewProd({ name: '', unit: '500 ml', priceRupees: '60' });
                    loadData();
                  }}
                >
                  Add Product
                </button>
              </div>
            </div>

            <div className="card">
              <h3>Products Catalogue</h3>
              <table>
                <thead>
                  <tr><th>Name</th><th>Unit</th><th>Price</th><th>Status</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.id}>
                      <td><strong>{p.name}</strong></td>
                      <td>{p.unit}</td>
                      <td>{formatRupees(p.pricePaise)}</td>
                      <td><span className={`badge ${p.isActive ? 'badge-green' : 'badge-red'}`}>{p.isActive ? 'ACTIVE' : 'INACTIVE'}</span></td>
                      <td>
                        <div className="row">
                          <button
                            className="btn-outline"
                            onClick={() =>
                              setEditProduct({
                                id: p.id,
                                name: p.name,
                                unit: p.unit,
                                priceRupees: String(p.pricePaise / 100),
                              })
                            }
                          >
                            Edit
                          </button>
                          <button
                            className="btn-outline"
                            onClick={async () => {
                              await adminFetch(`/admin/products/${p.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ isActive: !p.isActive }),
                              });
                              loadData();
                            }}
                          >
                            Toggle Active
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'CUSTOMERS' && (
          <div className="card">
            <h3>Customers ({customers.length})</h3>
            <table>
              <thead>
                <tr><th>Name</th><th>Phone</th><th>Rider</th><th>Subscriptions</th><th>Wallet</th><th>Adjust</th></tr>
              </thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id}>
                    <td><strong>{c.name}</strong></td>
                    <td>{c.phone}</td>
                    <td>{c.assignedRider?.name || 'Unassigned'}</td>
                    <td>{c.subscriptions.map((s: any) => `${s.quantity}x ${s.product.name}`).join(', ') || 'None'}</td>
                    <td><strong>{formatRupees(c.walletBalancePaise)}</strong></td>
                    <td>
                      <button
                        className="btn-outline"
                        onClick={() =>
                          setWalletModal({
                            customer: c,
                            amountRupees: '100',
                            direction: 'IN',
                            reason: 'Goodwill credit',
                          })
                        }
                      >
                        Credit / Debit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'RIDERS' && (
          <div>
            <div className="card">
              <h3>Add Rider</h3>
              <div className="row">
                <input className="input" placeholder="Rider Name" value={newRider.name} onChange={(e) => setNewRider({ ...newRider, name: e.target.value })} />
                <input className="input" placeholder="Phone" value={newRider.phone} onChange={(e) => setNewRider({ ...newRider, phone: e.target.value })} />
                <button
                  className="btn"
                  onClick={async () => {
                    await adminFetch('/admin/riders', { method: 'POST', body: JSON.stringify(newRider) });
                    setNewRider({ name: '', phone: '' });
                    loadData();
                  }}
                >
                  Add Rider
                </button>
              </div>
            </div>
            <div className="card">
              <h3>Assign Customer to Rider Route</h3>
              <div className="row">
                <select className="input" value={assignForm.riderId} onChange={(e) => setAssignForm({ ...assignForm, riderId: e.target.value })}>
                  <option value="">Select Rider...</option>
                  {riders.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
                <select className="input" value={assignForm.customerId} onChange={(e) => setAssignForm({ ...assignForm, customerId: e.target.value })}>
                  <option value="">Select Customer...</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.phone})</option>)}
                </select>
                <input className="input" style={{ width: 90 }} placeholder="Order" value={assignForm.routeOrder} onChange={(e) => setAssignForm({ ...assignForm, routeOrder: e.target.value })} />
                <button
                  className="btn"
                  onClick={async () => {
                    if (!assignForm.riderId || !assignForm.customerId) return;
                    await adminFetch(`/admin/riders/${assignForm.riderId}/assign`, {
                      method: 'POST',
                      body: JSON.stringify({
                        assignments: [{ customerId: assignForm.customerId, routeOrder: Number(assignForm.routeOrder) || 1 }],
                      }),
                    });
                    loadData();
                  }}
                >
                  Assign to Route
                </button>
              </div>
            </div>
            <div className="card">
              <h3>Riders &amp; Assigned Routes</h3>
              {riders.map((r) => (
                <div key={r.id} style={{ marginBottom: 12, borderBottom: '1px solid #f1f5f9', paddingBottom: 10 }}>
                  <strong>{r.name}</strong> ({r.phone}) — {r.customers.length} assigned customers
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'OFFERS' && (
          <div>
            <div className="card">
              <h3>Create Offer</h3>
              <div className="row">
                <input className="input" placeholder="Title" value={newOffer.title} onChange={(e) => setNewOffer({ ...newOffer, title: e.target.value })} />
                <input className="input" placeholder="Description" value={newOffer.description} onChange={(e) => setNewOffer({ ...newOffer, description: e.target.value })} />
                <select className="input" value={newOffer.type} onChange={(e) => setNewOffer({ ...newOffer, type: e.target.value })}>
                  <option value="RECHARGE_BONUS">RECHARGE_BONUS</option>
                  <option value="NEW_SUBSCRIBER_FLAT_PRICE">NEW_SUBSCRIBER_FLAT_PRICE</option>
                  <option value="PERCENT_DISCOUNT">PERCENT_DISCOUNT</option>
                </select>
                <input className="input" style={{ width: 95 }} placeholder="Value (₹)" value={newOffer.valueRupees} onChange={(e) => setNewOffer({ ...newOffer, valueRupees: e.target.value })} />
                <input className="input" style={{ width: 115 }} placeholder="Min Recharge (₹)" value={newOffer.minRechargeRupees} onChange={(e) => setNewOffer({ ...newOffer, minRechargeRupees: e.target.value })} />
                <select className="input" value={newOffer.eligibility} onChange={(e) => setNewOffer({ ...newOffer, eligibility: e.target.value })}>
                  <option value="ALL">ALL</option>
                  <option value="NEW_SUBSCRIBER">NEW_SUBSCRIBER</option>
                </select>
                <input className="input" style={{ width: 125 }} placeholder="Start" value={newOffer.startDate} onChange={(e) => setNewOffer({ ...newOffer, startDate: e.target.value })} />
                <input className="input" style={{ width: 125 }} placeholder="End" value={newOffer.endDate} onChange={(e) => setNewOffer({ ...newOffer, endDate: e.target.value })} />
                <input className="input" style={{ width: 85 }} placeholder="Max Uses" value={newOffer.maxUsesPerUser} onChange={(e) => setNewOffer({ ...newOffer, maxUsesPerUser: e.target.value })} />
                <button
                  className="btn"
                  onClick={async () => {
                    await adminFetch('/admin/offers', {
                      method: 'POST',
                      body: JSON.stringify({
                        title: newOffer.title,
                        description: newOffer.description,
                        type: newOffer.type,
                        valuePaise: Math.round(Number(newOffer.valueRupees) * 100),
                        minRechargePaise: Math.round(Number(newOffer.minRechargeRupees) * 100),
                        eligibility: newOffer.eligibility,
                        startDate: newOffer.startDate,
                        endDate: newOffer.endDate,
                        maxUsesPerUser: Number(newOffer.maxUsesPerUser),
                        isActive: true,
                      }),
                    });
                    loadData();
                  }}
                >
                  Create Offer
                </button>
              </div>
            </div>

            <div className="card">
              <h3>Offers &amp; Usage Analytics</h3>
              <table>
                <thead>
                  <tr><th>Title</th><th>Type</th><th>Customers Used</th><th>Total Discount</th><th>Status</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  {offers.map((o) => (
                    <tr key={o.id}>
                      <td><strong>{o.title}</strong></td>
                      <td>{o.type}</td>
                      <td>{o.uniqueCustomersCount}</td>
                      <td>{formatRupees(o.totalDiscountPaise)}</td>
                      <td><span className={`badge ${o.isActive ? 'badge-green' : 'badge-red'}`}>{o.isActive ? 'ACTIVE' : 'OFF'}</span></td>
                      <td>
                        <div className="row">
                          <button
                            className="btn-outline"
                            onClick={() =>
                              setEditOffer({
                                id: o.id,
                                title: o.title,
                                valueRupees: String(o.valuePaise / 100),
                                endDate: o.endDate,
                              })
                            }
                          >
                            Edit
                          </button>
                          <button
                            className="btn-outline"
                            onClick={async () => {
                              await adminFetch(`/admin/offers/${o.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ isActive: !o.isActive }),
                              });
                              loadData();
                            }}
                          >
                            {o.isActive ? 'Switch Off' : 'Enable'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'COMPLAINTS' && (
          <div className="card">
            <h3>Customer Complaints Queue</h3>
            <table>
              <thead>
                <tr><th>Date</th><th>Customer</th><th>Category</th><th>Description</th><th>Status</th><th>Action</th></tr>
              </thead>
              <tbody>
                {complaints.map((c) => (
                  <tr key={c.id}>
                    <td>{c.deliveryDate}</td>
                    <td><strong>{c.user.name}</strong></td>
                    <td>{c.category}</td>
                    <td>{c.description}</td>
                    <td><span className={`badge ${c.status === 'RESOLVED' ? 'badge-green' : 'badge-amber'}`}>{c.status}</span></td>
                    <td>
                      {c.status === 'OPEN' && (
                        <button
                          className="btn-outline"
                          onClick={() => setResolveModal({ complaint: c, refundRupees: '60', adminNote: 'Refunded to wallet' })}
                        >
                          Resolve &amp; Refund
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'SETTINGS' && (
          <div className="card" style={{ maxWidth: 480 }}>
            <h3>IST Operational Cutoffs</h3>
            <p style={{ fontSize: 13, color: '#64748b' }}>All times are enforced server-side in Asia/Kolkata (IST).</p>
            <div className="form-col">
              <div>
                <span className="field-label">Nightly Order Cutoff (HH:MM IST)</span>
                <input className="input" style={{ width: '100%' }} value={settings.orderCutoffTime} onChange={(e) => setSettings({ ...settings, orderCutoffTime: e.target.value })} />
              </div>
              <div>
                <span className="field-label">Morning Rider Lockout (HH:MM IST)</span>
                <input className="input" style={{ width: '100%' }} value={settings.riderLockoutTime} onChange={(e) => setSettings({ ...settings, riderLockoutTime: e.target.value })} />
              </div>
              <button
                className="btn"
                onClick={async () => {
                  await adminFetch('/admin/settings', { method: 'PATCH', body: JSON.stringify(settings) });
                  loadData();
                }}
              >
                Save Settings
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Edit Product Modal */}
      {editProduct && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3>Edit Product</h3>
            <div className="form-col">
              <div>
                <span className="field-label">Name</span>
                <input className="input" style={{ width: '100%' }} value={editProduct.name} onChange={(e) => setEditProduct({ ...editProduct, name: e.target.value })} />
              </div>
              <div>
                <span className="field-label">Unit</span>
                <input className="input" style={{ width: '100%' }} value={editProduct.unit} onChange={(e) => setEditProduct({ ...editProduct, unit: e.target.value })} />
              </div>
              <div>
                <span className="field-label">Price (₹)</span>
                <input className="input" style={{ width: '100%' }} value={editProduct.priceRupees} onChange={(e) => setEditProduct({ ...editProduct, priceRupees: e.target.value })} />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button className="btn-outline" onClick={() => setEditProduct(null)}>Cancel</button>
                <button
                  className="btn"
                  onClick={async () => {
                    await adminFetch(`/admin/products/${editProduct.id}`, {
                      method: 'PATCH',
                      body: JSON.stringify({
                        name: editProduct.name,
                        unit: editProduct.unit,
                        pricePaise: Math.round(Number(editProduct.priceRupees) * 100),
                      }),
                    });
                    setEditProduct(null);
                    loadData();
                  }}
                >
                  Save Changes
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Wallet Adjustment Modal */}
      {walletModal && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3>Adjust Wallet: {walletModal.customer.name}</h3>
            <div className="form-col">
              <div>
                <span className="field-label">Type</span>
                <select className="input" style={{ width: '100%' }} value={walletModal.direction} onChange={(e) => setWalletModal({ ...walletModal, direction: e.target.value as 'IN' | 'OUT' })}>
                  <option value="IN">Credit (+)</option>
                  <option value="OUT">Debit (-)</option>
                </select>
              </div>
              <div>
                <span className="field-label">Amount (₹)</span>
                <input className="input" style={{ width: '100%' }} value={walletModal.amountRupees} onChange={(e) => setWalletModal({ ...walletModal, amountRupees: e.target.value })} />
              </div>
              <div>
                <span className="field-label">Required Reason</span>
                <input className="input" style={{ width: '100%' }} value={walletModal.reason} onChange={(e) => setWalletModal({ ...walletModal, reason: e.target.value })} />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button className="btn-outline" onClick={() => setWalletModal(null)}>Cancel</button>
                <button
                  className="btn"
                  onClick={async () => {
                    await adminFetch(`/admin/customers/${walletModal.customer.id}/wallet`, {
                      method: 'POST',
                      body: JSON.stringify({
                        direction: walletModal.direction,
                        amountPaise: Math.round(Number(walletModal.amountRupees) * 100),
                        reason: walletModal.reason,
                      }),
                    });
                    setWalletModal(null);
                    loadData();
                  }}
                >
                  Apply Adjustment
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Offer Modal */}
      {editOffer && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3>Edit Offer</h3>
            <div className="form-col">
              <div>
                <span className="field-label">Title</span>
                <input className="input" style={{ width: '100%' }} value={editOffer.title} onChange={(e) => setEditOffer({ ...editOffer, title: e.target.value })} />
              </div>
              <div>
                <span className="field-label">Value (₹)</span>
                <input className="input" style={{ width: '100%' }} value={editOffer.valueRupees} onChange={(e) => setEditOffer({ ...editOffer, valueRupees: e.target.value })} />
              </div>
              <div>
                <span className="field-label">End Date (YYYY-MM-DD)</span>
                <input className="input" style={{ width: '100%' }} value={editOffer.endDate} onChange={(e) => setEditOffer({ ...editOffer, endDate: e.target.value })} />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button className="btn-outline" onClick={() => setEditOffer(null)}>Cancel</button>
                <button
                  className="btn"
                  onClick={async () => {
                    await adminFetch(`/admin/offers/${editOffer.id}`, {
                      method: 'PATCH',
                      body: JSON.stringify({
                        title: editOffer.title,
                        valuePaise: Math.round(Number(editOffer.valueRupees) * 100),
                        endDate: editOffer.endDate,
                      }),
                    });
                    setEditOffer(null);
                    loadData();
                  }}
                >
                  Save Offer
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Resolve Complaint Modal */}
      {resolveModal && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3>Resolve Complaint</h3>
            <div className="form-col">
              <div>
                <span className="field-label">Wallet Refund (₹, 0 for none)</span>
                <input className="input" style={{ width: '100%' }} value={resolveModal.refundRupees} onChange={(e) => setResolveModal({ ...resolveModal, refundRupees: e.target.value })} />
              </div>
              <div>
                <span className="field-label">Admin Note</span>
                <input className="input" style={{ width: '100%' }} value={resolveModal.adminNote} onChange={(e) => setResolveModal({ ...resolveModal, adminNote: e.target.value })} />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button className="btn-outline" onClick={() => setResolveModal(null)}>Cancel</button>
                <button
                  className="btn"
                  onClick={async () => {
                    await adminFetch(`/admin/complaints/${resolveModal.complaint.id}/resolve`, {
                      method: 'POST',
                      body: JSON.stringify({
                        refundPaise: Math.round(Number(resolveModal.refundRupees) * 100),
                        adminNote: resolveModal.adminNote,
                      }),
                    });
                    setResolveModal(null);
                    loadData();
                  }}
                >
                  Confirm Resolution
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
