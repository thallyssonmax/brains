import { Link } from 'react-router-dom';

export function AdminHeader() {
 return <header className="admin-header"><div className="admin-header-inner"><Link to="/home" className="brand"><img className="brains-wordmark" src="/brains-logo-horizontal.svg" width={117} height={37} alt="Brains"/> <span className="badge">Admin</span></Link><Link className="text-btn" to="/home">Voltar ao produto</Link></div></header>;
}
