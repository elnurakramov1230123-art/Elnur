import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import AuthForm from "@/components/AuthForm";
export default function Register() {
  return (<><Nav /><main className="page"><div className="container"><h1 style={{ fontSize: "2.6rem" }}>Регистрация</h1><AuthForm initialMode="register" /></div></main><Footer /></>);
}
