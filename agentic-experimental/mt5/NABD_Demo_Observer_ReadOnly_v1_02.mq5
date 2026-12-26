#property strict
#property version "1.02"
#property description "NABD Render Demo quotes and candles only. No order functions."

input string InpDemoSensorKey = "";
input string InpGoldSymbol = "XAUUSD.m";
input string InpBitcoinSymbol = "BTCUSD.m";
const string URL = "https://nabd-agentic-ai-test.onrender.com/demo-sensor/observe";
const int CANDLE_WINDOW=240;
const int H4_HOURLY_LOOKBACK=1600;
bool goldNext=true;
long goldAcceptedAt=0, btcAcceptedAt=0;
datetime lastMessage=0;
string lastState="";
string goldState="WAIT", btcState="WAIT";

void State(const string s)
{
   Comment("NABD Demo Observer | Read only\n",s);
   datetime now=TimeGMT();
   if(s!=lastState || now-lastMessage>=60)
   {
      Print("[NABD DEMO OBSERVER] ",s);
      lastState=s;
      lastMessage=now;
   }
}
void MarketState(const string canonical,const string s)
{
   if(canonical=="XAUUSD") goldState=s;
   else btcState=s;
   State("XAUUSD "+goldState+" | BTCUSD "+btcState);
}
int Bytes(const string s, uchar &out[])
{
   int n=StringToCharArray(s,out,0,WHOLE_ARRAY,CP_UTF8);
   if(n<1) return 0;
   return ArrayResize(out,n-1);
}
bool Hash(const uchar &data[], uchar &out[])
{
   uchar empty[];
   return CryptEncode(CRYPT_HASH_SHA256,data,empty,out)==32;
}
bool Hmac(const string secret,const string msg,string &hex)
{
   uchar key[],hashed[],raw[],inner[],mid[],outer[],digest[];
   int n=Bytes(secret,key);
   if(n<32) return false;
   if(n>64)
   {
      if(!Hash(key,hashed)) return false;
      ArrayCopy(key,hashed,0,0,32);
      n=32;
   }
   int m=Bytes(msg,raw);
   if(m<=0) return false;
   if(ArrayResize(inner,64+m)!=64+m || ArrayResize(outer,96)!=96) return false;
   for(int i=0;i<64;i++)
   {
      int b=(i<n ? (int)key[i] : 0);
      inner[i]=(uchar)(b^54);
      outer[i]=(uchar)(b^92);
   }
   ArrayCopy(inner,raw,64,0,m);
   if(!Hash(inner,mid)) return false;
   ArrayCopy(outer,mid,64,0,32);
   if(!Hash(outer,digest)) return false;
   const string digits="0123456789abcdef";
   hex="";
   for(int i=0;i<32;i++)
      hex+=StringSubstr(digits,(int)digest[i]/16,1)+StringSubstr(digits,(int)digest[i]%16,1);
   return true;
}
bool SafeName(const string s,const int maxLen,const bool spaces=false)
{
   int n=StringLen(s);
   if(n<1 || n>maxLen) return false;
   for(int i=0;i<n;i++)
   {
      ushort c=StringGetCharacter(s,i);
      if((c>=48 && c<=57)||(c>=65 && c<=90)||(c>=97 && c<=122)||
         c==45||c==46||c==95||(spaces&&c==32)) continue;
      return false;
   }
   return true;
}
bool Demo(const string server)
{
   string lower=server;
   StringToLower(lower);
   return AccountInfoInteger(ACCOUNT_TRADE_MODE)==ACCOUNT_TRADE_MODE_DEMO &&
          SafeName(server,100,true) && StringFind(lower,"demo")>=0;
}
string Num(const double n) { return DoubleToString(n,8); }
string Bar(const long at,const MqlRates &r,const int digits)
{
   return "["+IntegerToString(at)+","+DoubleToString(r.open,digits)+","+DoubleToString(r.high,digits)+
          ","+DoubleToString(r.low,digits)+","+DoubleToString(r.close,digits)+","+IntegerToString(r.tick_volume)+"]";
}
bool OkBar(const MqlRates &r)
{
   return r.low>0 && r.low<=MathMin(r.open,r.close) && r.high>=MathMax(r.open,r.close);
}
bool Candles(const string symbol,const ENUM_TIMEFRAMES tf,const int period,
             const int limit,const int digits,const long shift,const long now,string &json)
{
   MqlRates rates[];
   int n=CopyRates(symbol,tf,1,limit,rates);
   if(n<2) return false;
   int count=0;
   long prev=0;
   json="[";
   for(int i=0;i<n;i++)
   {
      long t=(long)rates[i].time-shift;
      if(t<=prev || t%period!=0 || t+period>now || !OkBar(rates[i])) continue;
      if(count>0) json+=",";
      json+=Bar(t,rates[i],digits);
      prev=t;
      count++;
   }
   json+="]";
   return count>=2 && now-(prev+period)<=2*period;
}
// Construct real UTC H4 from four consecutive, completed broker H1 bars.
// Skips incomplete groups rather than shifting labels or filling gaps.
bool UtcH4(const string symbol,const int digits,const long shift,const long now,string &json)
{
   MqlRates rates[];
   int n=CopyRates(symbol,PERIOD_H1,1,H4_HOURLY_LOOKBACK,rates);
   if(n<8) return false;
   int count=0;
   long last=0, newer=0;
   string rows[];
   if(ArrayResize(rows,CANDLE_WINDOW)!=CANDLE_WINDOW) return false;
   for(int i=n-4;i>=0 && count<CANDLE_WINDOW;i--)
   {
      long t=(long)rates[i].time-shift;
      if((newer>0 && t>=newer) || t%14400!=0 || t+14400>now) continue;
      MqlRates bar=rates[i];
      if(!OkBar(bar)) continue;
      bool good=true;
      for(int j=1;j<4;j++)
      {
         if((long)rates[i+j].time-shift!=t+3600*j || !OkBar(rates[i+j]))
         { good=false; break; }
         bar.high=MathMax(bar.high,rates[i+j].high);
         bar.low=MathMin(bar.low,rates[i+j].low);
         bar.close=rates[i+j].close;
         bar.tick_volume+=rates[i+j].tick_volume;
      }
      if(!good) continue;
      if(count==0) last=t;
      rows[count++]=Bar(t,bar,digits);
      newer=t;
      i-=3;
   }
   json="[";
   for(int k=count-1;k>=0;k--) json+=(k==count-1?"":",")+rows[k];
   json+="]";
   return count>=2 && now-(last+14400)<=28800;
}
bool Snapshot(const string canonical,const string symbol,const string server,
              const long shift,const long login,string &json,string &why)
{
   MqlTick q;
   if(!SymbolInfoTick(symbol,q) || q.bid<=0 || q.ask<=q.bid)
   { why="QUOTE_UNAVAILABLE"; return false; }
   long now=(long)TimeGMT(), tick=(long)q.time-shift;
   if(tick>now || now-tick>2) { why="WAIT_FRESH_QUOTE"; return false; }
   double ts=SymbolInfoDouble(symbol,SYMBOL_TRADE_TICK_SIZE),
          tv=SymbolInfoDouble(symbol,SYMBOL_TRADE_TICK_VALUE),
          cs=SymbolInfoDouble(symbol,SYMBOL_TRADE_CONTRACT_SIZE);
   if(ts<=0 || tv<=0 || cs<=0) { why="CONTRACT_UNAVAILABLE"; return false; }
   long digits=0;
   if(!SymbolInfoInteger(symbol,SYMBOL_DIGITS,digits) || digits<0 || digits>8)
   { why="INVALID_BROKER_DIGITS"; return false; }
   string m5,m15,h1,h4;
   if(!Candles(symbol,PERIOD_M5,300,CANDLE_WINDOW,(int)digits,shift,now,m5) ||
      !Candles(symbol,PERIOD_M15,900,CANDLE_WINDOW,(int)digits,shift,now,m15) ||
      !Candles(symbol,PERIOD_H1,3600,CANDLE_WINDOW,(int)digits,shift,now,h1) ||
      !UtcH4(symbol,(int)digits,shift,now,h4))
   { why="WAIT_CLOSED_CANDLES"; return false; }
   json="{\"environment\":\"EXPERIMENTAL_NABD_AGENTIC\",\"accountType\":\"DEMO\",\"executionEnabled\":false,"+
        "\"symbol\":\""+canonical+"\",\"brokerSymbol\":\""+symbol+"\",\"brokerServer\":\""+server+"\","+
        "\"timestamp\":"+IntegerToString(tick)+",\"bid\":"+Num(q.bid)+",\"ask\":"+Num(q.ask)+
        ",\"tickSize\":"+Num(ts)+",\"tickValue\":"+Num(tv)+",\"contractSize\":"+Num(cs)+
        ",\"accountLogin\":"+IntegerToString(login)+",\"candleEncoding\":\"OHLCV_TUPLE_V1\"" +
        ",\"candlesM5\":"+m5+",\"candlesM15\":"+m15+",\"candlesH1\":"+h1+",\"candlesH4\":"+h4+"}";
   return true;
}
// Keep round robin priority. If the scheduled market has no fresh price,
// use an otherwise idle timer only for an overdue, freshly rebuilt snapshot.
// No quote reuse, no second HTTP request and no change to trade permissions.
bool PickSnapshot(const string server,const long shift,const long login,const long now,
                  string &canonical,string &snapshot)
{
   bool primaryGold=goldNext;
   goldNext=!goldNext;
   canonical=primaryGold?"XAUUSD":"BTCUSD";
   string symbol=primaryGold?InpGoldSymbol:InpBitcoinSymbol;
   string why="";
   if(Snapshot(canonical,symbol,server,shift,login,snapshot,why)) return true;
   MarketState(canonical,why);
   if(why!="WAIT_FRESH_QUOTE" && why!="QUOTE_UNAVAILABLE") return false;
   long otherAccepted=primaryGold?btcAcceptedAt:goldAcceptedAt;
   if(otherAccepted>0 && (now<otherAccepted || now-otherAccepted<4)) return false;
   canonical=primaryGold?"BTCUSD":"XAUUSD";
   symbol=primaryGold?InpBitcoinSymbol:InpGoldSymbol;
   snapshot="";
   why="";
   if(Snapshot(canonical,symbol,server,shift,login,snapshot,why)) return true;
   MarketState(canonical,why);
   return false;
}
int OnInit()
{
   if(!Demo(AccountInfoString(ACCOUNT_SERVER))) { State("DEMO_ACCOUNT_REQUIRED"); return INIT_FAILED; }
   uchar key[];
   if(Bytes(InpDemoSensorKey,key)<32) { State("DEMO_SENSOR_KEY_REQUIRED"); return INIT_PARAMETERS_INCORRECT; }
   if(!SafeName(InpGoldSymbol,64) || !SafeName(InpBitcoinSymbol,64))
   { State("INVALID_SYMBOL_NAMES"); return INIT_PARAMETERS_INCORRECT; }
   if(!SymbolSelect(InpGoldSymbol,true) || !SymbolSelect(InpBitcoinSymbol,true))
   { State("CHECK_SYMBOLS_IN_MARKET_WATCH"); return INIT_PARAMETERS_INCORRECT; }
   if(!EventSetTimer(2)) { State("TIMER_START_FAILED"); return INIT_FAILED; }
   State("STARTED_READ_ONLY");
   return INIT_SUCCEEDED;
}
void OnDeinit(const int reason) { EventKillTimer(); Comment(""); }
void OnTimer()
{
   string server=AccountInfoString(ACCOUNT_SERVER);
   long login=AccountInfoInteger(ACCOUNT_LOGIN);
   if(login<=0 || !Demo(server) || !TerminalInfoInteger(TERMINAL_CONNECTED))
   { State("WAIT_CONNECTED_DEMO_ACCOUNT"); return; }
   long serverNow=(long)TimeTradeServer(), utcNow=(long)TimeGMT();
   if(serverNow<=0 || utcNow<=0) { State("WAIT_CLOCK"); return; }
   long delta=serverNow-utcNow;
   long shift=(long)MathRound((double)delta/3600.0)*3600;
   if(MathAbs((double)(delta-shift))>8.0 || MathAbs((double)shift)>50400.0)
   { State("CHECK_VPS_CLOCK_OR_BROKER_TIMEZONE"); return; }
   // One symbol per request so two full histories never exceed the existing body limit.
   string canonical="",snapshot="";
   if(!PickSnapshot(server,shift,login,utcNow,canonical,snapshot)) return;
   if(!Demo(AccountInfoString(ACCOUNT_SERVER)) || server!=AccountInfoString(ACCOUNT_SERVER) ||
      login!=AccountInfoInteger(ACCOUNT_LOGIN) || !TerminalInfoInteger(TERMINAL_CONNECTED))
   { State("DEMO_ACCOUNT_CHANGED"); return; }
   string stamp=IntegerToString((long)TimeGMT()),mac="";
   string body="{\"source\":\"ISOLATED_MT5_DEMO_SENSOR\",\"ordersSupported\":false,\"capturedAt\":"+stamp+
       ",\"symbols\":{\""+canonical+"\":"+snapshot+"}}";
   uchar data[];
   int size=Bytes(body,data);
   if(size<=0 || size>120000 || !Hmac(InpDemoSensorKey,stamp+"\n"+body,mac))
   { MarketState(canonical,"SIGNING_OR_PAYLOAD_ERROR"); return; }
   char post[],response[];
   if(ArrayResize(post,size)!=size) { MarketState(canonical,"PAYLOAD_MEMORY_ERROR"); return; }
   for(int i=0;i<size;i++) post[i]=(char)data[i];
   string responseHeaders;
   string headers="Content-Type: application/json\r\nX-NABD-Sensor-Timestamp: "+stamp+
                  "\r\nX-NABD-Sensor-Signature: "+mac+"\r\n";
   ResetLastError();
   int status=WebRequest("POST",URL,headers,8000,post,response,responseHeaders);
   int err=GetLastError();
   if(status==202)
   {
      if(canonical=="XAUUSD") goldAcceptedAt=utcNow;
      else btcAcceptedAt=utcNow;
      MarketState(canonical,"RENDER_DEMO_ACCOUNT_BOUND_HTTP_202");
   }
   else if(status==-1) MarketState(canonical,"WEBREQUEST_FAILED MT5="+IntegerToString(err));
   else MarketState(canonical,"RENDER_DEMO_HTTP_"+IntegerToString(status));
}
