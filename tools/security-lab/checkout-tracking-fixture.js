import {readFile} from 'node:fs/promises'
import {datesFixture, actorQuery, actors, book, id} from './payment-dates-fixture.js'

export const jpeg = Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(400),Buffer.from('ffd9','hex')]).toString('base64')
export const sale = {bookId:book, customerId:null, customerName:'Test', paid:80000, method:'cash',
  items:[{productId:id(990),name:'Jersey',price:80000,qty:1,unit:'pcs'}],
  discount:0,dueDate:null,notes:'',designerId:actors.foreign.admin,productionDeadline:'2027-09-01T13:00'}

export async function setup(t) {
  const db = await datesFixture(t)
  const install = async name => db.exec(await readFile(new URL('../../supabase/security-stage2/'+name+'.sql',import.meta.url),'utf8'))
  await db.exec('alter table auth.sessions add column not_after timestamptz')
  for (const name of ['007_account_lifecycle','017_production','018_production_staff','019_production_assignments',
    '020_design_assignment','021_production_deadlines','022_production_push','024_staff_login','025_staff_pin_gate']) await install(name)
  await db.exec(`insert into products(id,name,price,stock,unit) values ('${id(990)}','Jersey',80000,0,'pcs');
    insert into admin_book_access(admin_id,book_id) values ('${actors.foreign.admin}','${book}');
    insert into pos_security.production_staff values ('${actors.foreign.admin}','Desain')`)
  const run = async (sql,args=[],actor='cashier',role='authenticated') =>
    (await actorQuery(db,'select '+sql+' as result',args,{actor,role}))[0].result
  for(const actor of ['cashier','foreign']) await run('pos_staff_login($1,$2,false)',
    [actors[actor].auth,actors[actor].session],actor,'service_role')
  const checkout = (n=815,body=sale)=>run('pos_checkout($1,$2)',[id(n),body])
  const link = (r,actor,role)=>run('production_invoice_link($1,$2,$3,$4,$5)',
    [r.id,r.invoice_no,r.customer_id,r.customer_phone||'',r.version],actor,role)
  const track = (token,step=null)=>run('production_track($1,$2)',[token,step],'cashier','anon')
  const start = (oid,mode,photo=jpeg,idx=0)=>run("production_step($1,$2,$3,$4,'')",[oid,mode,idx,photo])
  const migrate = ()=>install('026_checkout_tracking')
  return {db,migrate,checkout,link,track,start,run,install}
}
