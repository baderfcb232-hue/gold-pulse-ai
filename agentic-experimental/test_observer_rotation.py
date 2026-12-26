"""Exercise the observer's actual selection function with C++ stubs, no network or terminal."""
import pathlib
import shutil
import subprocess
import tempfile
import unittest

source = (pathlib.Path(__file__).parent / "mt5/NABD_Demo_Observer_ReadOnly_v1_02.mq5").read_text()


class ObserverRotation(unittest.TestCase):
    def test_only_one_webrequest_per_timer(self):
        timer = source.split("void OnTimer()", 1)[1]
        self.assertEqual(source.count("WebRequest("), 1)
        self.assertLess(timer.index("PickSnapshot("), timer.index("DEMO_ACCOUNT_CHANGED"))
        self.assertLess(timer.index("DEMO_ACCOUNT_CHANGED"), timer.index("WebRequest("))
        self.assertNotIn("OrderSend", source)
        self.assertIn("now-tick>2", source)
        self.assertIn("if(status==202)", timer)

    @unittest.skipUnless(shutil.which("g++"), "Requires g++")
    def test_idle_slot_only(self):
        code = source[source.index("bool PickSnapshot("):source.index("int OnInit()")]
        fixture = r"""
#include <string>
#include <cassert>
using std::string;
bool goldNext=true;
long goldAcceptedAt=0,btcAcceptedAt=0;
string InpGoldSymbol="G",InpBitcoinSymbol="B",failure="WAIT_FRESH_QUOTE";
bool gold=false,btc=true;
int attempts=0;
void MarketState(string,string){}
bool Snapshot(string canonical,string symbol,string server,long shift,long login,string& body,string& why){
 assert(server=="Demo"&&shift==7200&&login==1);
 assert((canonical=="XAUUSD"&&symbol=="G")||(canonical=="BTCUSD"&&symbol=="B"));
 attempts++;
 if(symbol=="G"?gold:btc){body=symbol;return true;}
 why=failure;body="bad";return false;
}
"""
        checks = r"""
int main(){
 string name,body;
 auto run=[&](long t){attempts=0;return PickSnapshot("Demo",7200,1,t,name,body);};
 assert(run(100)&&name=="BTCUSD"&&body=="B"&&attempts==2);
 btcAcceptedAt=100;
 assert(run(102)&&name=="BTCUSD"&&attempts==1);
 btcAcceptedAt=102;
 assert(!run(104)&&attempts==1);
 btc=false;
 assert(!run(106)&&attempts==2);
 btc=true;
 assert(run(108)&&body=="B"&&attempts==2);
 gold=true;
 assert(run(110)&&name=="BTCUSD"&&attempts==1);
 assert(run(112)&&name=="XAUUSD"&&attempts==1);
 btc=false;failure="WAIT_CLOSED_CANDLES";
 assert(!run(114)&&attempts==1);
 goldNext=false;failure="QUOTE_UNAVAILABLE";
 assert(run(116)&&name=="XAUUSD"&&body=="G"&&attempts==2);
}
"""
        with tempfile.TemporaryDirectory() as tmp:
            executable = pathlib.Path(tmp) / "rotation"
            subprocess.run(["g++", "-std=c++17", "-x", "c++", "-", "-o", str(executable)],
                           input=fixture+code+checks, text=True, check=True)
            subprocess.run([str(executable)], check=True)
