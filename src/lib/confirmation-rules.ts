export function confirmationEligibility(report:{status:string;trust_score:number;observed_at:string;reporter_id:string|null},userId:string,now:number){
 if(report.status!=='active'||report.trust_score<.2||now-Date.parse(report.observed_at)>1200000||Date.parse(report.observed_at)>now)return 'This event is too old to confirm. Please make a new report.';
 if(report.reporter_id===userId)return 'You cannot confirm your own report.';
 return null;
}
