import { useParams } from "react-router";
import CampaignView from "./Campaign";
import List from "./List";
import "./campaigns.css";

export default function Campaigns() {
  const { id } = useParams();
  return id ? <CampaignView key={id} id={Number(id)} /> : <List />;
}
