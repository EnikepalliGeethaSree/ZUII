/**
 * Builds server/data/destinations.json.
 *
 * Only names, categories and riding tags are curated here. Coordinates, descriptions, photos and photo
 * credits are pulled from Wikipedia / Wikimedia Commons, and any place without a published coordinate,
 * or implausibly far from its destination, is dropped rather than guessed.
 */
import { writeFileSync } from 'node:fs';
import { haversineKm } from '../shared/src/geo';

// [title, display name, region, tags, terrain, best months, attractions "Wiki title|category|display"]
type Row = [string, string, string, string, 'plains' | 'hills' | 'high-mountain' | 'coastal' | 'desert', string, string[]];
const ROWS: Row[] = [
  ['Kodaikanal', 'Kodaikanal', 'Tamil Nadu', 'mountains ghats peaceful nature photography waterfalls', 'hills', 'Oct-Mar', ['Kodaikanal Lake|lake', 'Pillar Rocks, Kodaikanal|viewpoint', 'Bear Shola Falls|waterfall', 'Silver Cascade Falls|waterfall|Silver Cascade Falls', 'Silver Cascade|waterfall', 'Coaker\'s Walk|viewpoint', 'Bryant Park, Kodaikanal|garden', 'Dolphin\'s Nose, Kodaikanal|viewpoint', 'Berijam Lake|lake', 'Guna Caves|nature', 'Kurinji Andavar Temple|cultural', 'Thalaiyar Falls|waterfall']],
  ['Ooty', 'Ooty', 'Tamil Nadu', 'mountains ghats nature scenic photography', 'hills', 'Oct-Jun', ['Doddabetta|viewpoint', 'Ooty Lake|lake', 'Government Botanical Gardens, Ooty|garden', 'Pykara|lake', 'Avalanche Lake (India)|lake', 'Emerald Lake (India)|lake', 'Mudumalai National Park|wildlife', 'Catherine Falls|waterfall']],
  ['Coonoor', 'Coonoor', 'Tamil Nadu', 'mountains ghats peaceful nature', 'hills', 'Oct-Jun', ['Sim\'s Park|garden', 'Lamb\'s Rock|viewpoint', 'Dolphin\'s Nose, Coonoor|viewpoint', 'Law\'s Falls|waterfall', 'Droog Fort|historical', 'Catherine Falls|waterfall']],
  ['Yercaud', 'Yercaud', 'Tamil Nadu', 'mountains ghats peaceful nature', 'hills', 'Sep-May', ['Yercaud Lake|lake', 'Emerald Lake, Yercaud|lake', 'Kiliyur Falls|waterfall', 'Pagoda Point|viewpoint', 'Shevaroy Hills|nature']],
  ['Valparai', 'Valparai', 'Tamil Nadu', 'mountains ghats peaceful nature wildlife photography', 'hills', 'Sep-Mar', ['Aliyar Reservoir|lake', 'Sholayar Dam|lake', 'Monkey Falls|waterfall', 'Anamalai Tiger Reserve|wildlife', 'Athirappilly Falls|waterfall']],
  ['Yelagiri', 'Yelagiri', 'Tamil Nadu', 'mountains ghats peaceful weekend', 'hills', 'Oct-Mar', ['Punganoor Lake|lake', 'Jalagamparai Waterfalls|waterfall', 'Jalagamparai|waterfall', 'Vainu Bappu Observatory|cultural']],
  ['Kolli Hills', 'Kolli Hills', 'Tamil Nadu', 'mountains ghats adventure waterfalls peaceful', 'hills', 'Sep-Feb', ['Agaya Gangai|waterfall', 'Arapaleeswarar Temple, Kolli Hills|cultural', 'Arapaleeswarar temple|cultural']],
  ['Mamallapuram', 'Mahabalipuram', 'Tamil Nadu', 'coastal history photography food weekend', 'coastal', 'Nov-Mar', ['Shore Temple|historical', 'Pancha Rathas|historical', 'Krishna\'s Butterball|historical', 'Descent of the Ganges (Mahabalipuram)|historical', 'Covelong|beach', 'Tiger Cave (Mahabalipuram)|historical']],
  ['Pondicherry (city)', 'Pondicherry', 'Puducherry', 'coastal food history peaceful', 'coastal', 'Oct-Mar', ['Promenade Beach|beach', 'Auroville|cultural', 'Arikamedu|historical', 'Paradise Beach, Pondicherry|beach', 'Basilica of the Sacred Heart of Jesus, Pondicherry|cultural', 'Chunnambar Boat House|lake', 'Ousteri Wetland and National Park|nature']],
  ['Rameswaram', 'Rameswaram', 'Tamil Nadu', 'coastal history photography spiritual scenic', 'coastal', 'Oct-Mar', ['Dhanushkodi|beach', 'Ramanathaswamy Temple|cultural', 'Pamban Bridge|viewpoint', 'Pamban Lighthouse|viewpoint']],
  ['Kanyakumari', 'Kanyakumari', 'Tamil Nadu', 'coastal photography spiritual history', 'coastal', 'Oct-Mar', ['Vivekananda Rock Memorial|cultural', 'Thiruvalluvar Statue|cultural', 'Vattakottai Fort|historical', 'Padmanabhapuram Palace|historical', 'Muttom, Kanyakumari|beach']],
  ['Gingee', 'Gingee', 'Tamil Nadu', 'history photography weekend adventure', 'plains', 'Nov-Feb', ['Gingee Fort|historical', 'Mel Sithamur Jain Math|cultural']],
  ['Madikeri', 'Coorg (Madikeri)', 'Karnataka', 'mountains ghats nature waterfalls peaceful food', 'hills', 'Oct-May', ['Abbey Falls|waterfall', 'Raja\'s Seat|viewpoint', 'Madikeri Fort|historical', 'Talakaveri|cultural', 'Dubare|wildlife', 'Namdroling Monastery|cultural', 'Iruppu Falls|waterfall', 'Mandalpatti|viewpoint', 'Tadiandamol|adventure']],
  ['Chikmagalur', 'Chikkamagaluru', 'Karnataka', 'mountains ghats nature waterfalls adventure', 'hills', 'Sep-Mar', ['Mullayanagiri|viewpoint', 'Baba Budangiri|viewpoint', 'Hebbe Falls|waterfall', 'Kemmangundi|viewpoint', 'Kallathigiri Falls|waterfall', 'Bhadra Wildlife Sanctuary|wildlife', 'Belavadi|historical', 'Manikyadhara Falls|waterfall']],
  ['Sakleshpur', 'Sakleshpur', 'Karnataka', 'mountains ghats peaceful nature weekend', 'hills', 'Oct-Mar', ['Manjarabad fort|historical', 'Manjarabad Fort|historical', 'Bisle Ghat|viewpoint', 'Jenukal Gudda|adventure', 'Hemavathi Reservoir|lake', 'Gorur Dam|lake', 'Shettihalli Rosary Church|historical']],
  ['Agumbe', 'Agumbe', 'Karnataka', 'mountains ghats nature waterfalls peaceful', 'hills', 'Oct-Feb', ['Onake Abbi Falls|waterfall', 'Barkana Falls|waterfall', 'Kunchikal Falls|waterfall', 'Kavaledurga|historical', 'Kavaledurga Fort|historical', 'Sringeri Sharada Peetham|cultural', 'Kundadri|viewpoint']],
  ['Hampi', 'Hampi', 'Karnataka', 'history photography peaceful adventure', 'plains', 'Oct-Feb', ['Virupaksha Temple, Hampi|historical', 'Vitthala Temple, Hampi|historical', 'Anegundi|historical', 'Tungabhadra Dam|lake', 'Hazara Rama Temple, Hampi|historical', 'Anjanadri Hill|viewpoint', 'Achyutaraya Temple, Hampi|historical', 'Daroji Sloth Bear Sanctuary|wildlife']],
  ['Badami', 'Badami', 'Karnataka', 'history photography', 'plains', 'Oct-Mar', ['Badami cave temples|historical', 'Pattadakal|historical', 'Aihole|historical', 'Mahakuta group of temples|historical', 'Banashankari Temple|cultural', 'Bhutanatha group of temples, Badami|historical']],
  ['Gokarna, Karnataka', 'Gokarna', 'Karnataka', 'coastal peaceful photography', 'coastal', 'Oct-Mar', ['Mahabaleshwar Temple, Gokarna|cultural', 'Om Beach|beach', 'Mirjan Fort|historical', 'Yana, India|nature', 'Vibhooti Falls|waterfall', 'Kudle beach|beach']],
  ['Murudeshwar', 'Murudeshwar', 'Karnataka', 'coastal spiritual photography scenic', 'coastal', 'Oct-Mar', ['Murdeshwar Temple|cultural', 'Netrani Island|adventure', 'Bhatkal|historical', 'Apsarakonda|waterfall', 'Maravanthe|beach', 'Jog Falls|waterfall']],
  ['Dandeli', 'Dandeli', 'Karnataka', 'nature adventure wildlife peaceful', 'hills', 'Oct-May', ['Kali Tiger Reserve|wildlife', 'Supa Dam|lake', 'Syntheri Rocks|nature', 'Kavala Caves|nature', 'Ulavi|cultural']],
  ['Nandi Hills, India', 'Nandi Hills', 'Karnataka', 'mountains weekend photography history', 'hills', 'Sep-Mar', ['Tipu\'s Drop|viewpoint', 'Bhoga Nandeeshwara Temple|historical', 'Skandagiri|adventure', 'Muddenahalli|cultural', 'Rangasthala|historical']],
  ['Biligiriranga Hills', 'BR Hills', 'Karnataka', 'mountains nature wildlife peaceful weekend', 'hills', 'Oct-May', ['Biligiri Rangaswamy Temple Wildlife Sanctuary|wildlife', 'Biligiriranga Swamy Temple|cultural', 'Shivanasamudra Falls|waterfall', 'Talakadu|historical', 'Himavad Gopalaswamy Betta|viewpoint']],
  ['Srirangapatna', 'Srirangapatna', 'Karnataka', 'history weekend food photography', 'plains', 'Sep-Mar', ['Ranganathaswamy Temple, Srirangapatna|historical', 'Daria Daulat Bagh|historical', 'Ranganathittu Bird Sanctuary|wildlife', 'Krishna Raja Sagara|lake', 'Mysore Palace|historical', 'Brindavan Gardens|garden']],
  ['Shivanasamudra Falls', 'Shivanasamudra', 'Karnataka', 'waterfalls nature weekend', 'plains', 'Jul-Jan', ['Talakadu|historical', 'Somnathpur|historical', 'Chennakesava Temple, Somanathapura|historical', 'Mekedatu|nature']],
  ['Munnar', 'Munnar', 'Kerala', 'mountains ghats nature peaceful photography waterfalls', 'hills', 'Sep-Mar', ['Eravikulam National Park|wildlife', 'Mattupetty Dam|lake', 'Mattupetty|lake', 'Attukad Waterfalls|waterfall', 'Top Station|viewpoint', 'Kundala Lake|lake', 'Cheeyappara Waterfalls|waterfall', 'Lakkam Waterfalls|waterfall', 'Pothamedu|viewpoint', 'Chinnar Wildlife Sanctuary|wildlife']],
  ['Wayanad district', 'Wayanad', 'Kerala', 'mountains ghats nature waterfalls history adventure', 'hills', 'Oct-May', ['Edakkal caves|historical', 'Edakkal Caves|historical', 'Banasura Sagar Dam|lake', 'Pookode Lake|lake', 'Soochipara Falls|waterfall', 'Chembra Peak|adventure', 'Meenmutty Falls, Wayanad|waterfall', 'Kuruvadweep|nature', 'Thirunelli Temple|cultural', 'Lakkidi|viewpoint']],
  ['Vagamon', 'Vagamon', 'Kerala', 'mountains ghats peaceful nature', 'hills', 'Sep-Mar', ['Illikkal Kallu|viewpoint', 'Marmala waterfall|waterfall', 'Marmala Waterfall|waterfall', 'Ilaveezhapoonchira|viewpoint', 'Idukki Dam|lake', 'Kurisumala Ashram|cultural', 'Parunthumpara|viewpoint']],
  ['Varkala', 'Varkala', 'Kerala', 'coastal peaceful photography food', 'coastal', 'Oct-Mar', ['Varkala Cliff|viewpoint', 'Janardanaswamy Temple|cultural', 'Papanasam Beach|beach', 'Anchuthengu Fort|historical', 'Anjengo Fort|historical', 'Jatayu Earth\'s Center Nature Park|viewpoint', 'Kappil, Thiruvananthapuram|beach']],
  ['Alappuzha', 'Alappuzha', 'Kerala', 'coastal peaceful food nature', 'coastal', 'Sep-Mar', ['Alappuzha Beach|beach', 'Alappuzha Lighthouse|viewpoint', 'Vembanad|lake', 'Kumarakom Bird Sanctuary|wildlife', 'Marari Beach|beach', 'Ambalappuzha Sree Krishna Swamy Temple|cultural']],
  ['Araku Valley', 'Araku Valley', 'Andhra Pradesh', 'mountains ghats nature peaceful photography waterfalls', 'hills', 'Oct-Mar', ['Borra Caves|nature', 'Katiki Waterfalls|waterfall', 'Ananthagiri Hills|viewpoint', 'Anantagiri mandal, Alluri Sitharama Raju district|nature', 'Chaparai|waterfall', 'Deomali (mountain)|adventure', 'Duduma Waterfalls|waterfall']],
  ['Lambasingi', 'Lambasingi', 'Andhra Pradesh', 'mountains ghats peaceful nature photography', 'hills', 'Nov-Feb', ['Kothapalli Waterfalls|waterfall', 'Tajangi Reservoir|lake', 'Chintapalle|nature']],
  ['Horsley Hills', 'Horsley Hills', 'Andhra Pradesh', 'mountains peaceful weekend nature', 'hills', 'Oct-Mar', ['Koundinya Wildlife Sanctuary|wildlife', 'Rishi Valley School|cultural', 'Gurramkonda Fort|historical', 'Gurramkonda|historical', 'Kaigal Falls|waterfall']],
  ['Gandikota', 'Gandikota', 'Andhra Pradesh', 'history adventure photography peaceful weekend', 'plains', 'Oct-Feb', ['Gandikota Fort|historical', 'Belum Caves|nature', 'Mylavaram Dam|lake', 'Owk Reservoir|lake', 'Yaganti temple|cultural', 'Sri Yaganti Uma Maheswara Temple|cultural']],
  ['Lepakshi', 'Lepakshi', 'Andhra Pradesh', 'history weekend photography', 'plains', 'Oct-Feb', ['Veerabhadra Temple, Lepakshi|historical', 'Penukonda Fort|historical', 'Penukonda|historical', 'Thimmamma Marrimanu|nature']],
  ['Srisailam', 'Srisailam', 'Andhra Pradesh', 'ghats nature spiritual wildlife', 'hills', 'Oct-Feb', ['Srisailam Dam|lake', 'Mallikarjuna Temple, Srisailam|cultural', 'Nagarjunsagar-Srisailam Tiger Reserve|wildlife', 'Akkamahadevi Caves|nature', 'Mallela Theertham|waterfall']],
  ['Papikonda National Park', 'Maredumilli & Papikondalu', 'Andhra Pradesh', 'nature peaceful waterfalls ghats', 'hills', 'Oct-Feb', ['Rampachodavaram|nature', 'Maredumilli|nature', 'Bhadrachalam Temple|cultural']],
  ['Ananthagiri Hills', 'Ananthagiri Hills', 'Telangana', 'nature weekend peaceful', 'hills', 'Jul-Feb', ['Anantha Padmanabha Swamy Temple, Ananthagiri|cultural', 'Kotepally Reservoir|lake', 'Osman Sagar|lake']],
  ['Warangal', 'Warangal', 'Telangana', 'history photography food', 'plains', 'Oct-Mar', ['Warangal Fort|historical', 'Thousand Pillar Temple|historical', 'Ramappa Temple|historical', 'Bhadrakali Temple, Warangal|cultural', 'Pakhal Lake|lake', 'Laknavaram Lake|lake']],
  ['Lonavala', 'Lonavala', 'Maharashtra', 'mountains ghats weekend waterfalls history food', 'hills', 'Jun-Feb', ['Karla Caves|historical', 'Bhaja Caves|historical', 'Lohagad|historical', 'Visapur Fort|historical', 'Bhushi Dam|lake', 'Pawna Lake|lake', 'Pavana Dam|lake', 'Rajmachi Fort|historical', 'Duke\'s Nose|viewpoint']],
  ['Mahabaleshwar', 'Mahabaleshwar', 'Maharashtra', 'mountains ghats scenic nature food history', 'hills', 'Oct-Jun', ['Pratapgad|historical', 'Venna Lake|lake', 'Lingmala Waterfall|waterfall', 'Panchgani|viewpoint', 'Old Mahabaleshwar|cultural', 'Tapola|lake', 'Kaas Plateau Reserved Forest|nature', 'Kaas Plateau|nature', 'Rajpuri Caves|nature']],
  ['Bhandardara', 'Bhandardara', 'Maharashtra', 'mountains nature peaceful waterfalls adventure', 'hills', 'Jul-Feb', ['Randha Falls|waterfall', 'Kalsubai|adventure', 'Ratangad|historical', 'Harishchandragad|adventure', 'Wilson Dam|lake', 'Amruteshwar Temple, Ratanwadi|historical', 'Lake Arthur|lake']],
  ['Alibag', 'Alibaug', 'Maharashtra', 'coastal weekend food history peaceful', 'coastal', 'Oct-Mar', ['Kolaba Fort|historical', 'Murud-Janjira|historical', 'Korlai Fort|historical', 'Kashid|beach', 'Kihim|beach', 'Khanderi|historical']],
  ['Ganpatipule', 'Ganpatipule', 'Maharashtra', 'coastal scenic peaceful food', 'coastal', 'Oct-Mar', ['Jaigad Fort|historical', 'Ratnadurg|historical', 'Thibaw Palace|historical', 'Swayambhu Ganapati Temple|cultural', 'Marleshwar Temple|cultural']],
  ['Malvan', 'Malvan & Tarkarli', 'Maharashtra', 'coastal peaceful food adventure', 'coastal', 'Oct-Mar', ['Sindhudurg Fort|historical', 'Tarkarli|beach', 'Vijaydurg Fort|historical', 'Devgad|beach', 'Kunkeshwar|cultural']],
  ['Amboli, Sindhudurg', 'Amboli', 'Maharashtra', 'mountains ghats waterfalls nature peaceful', 'hills', 'Jun-Feb', ['Amboli waterfall|waterfall', 'Sawantwadi|cultural', 'Tilari Dam|lake', 'Nangartas Falls|waterfall']],
  ['Lavasa', 'Lavasa', 'Maharashtra', 'mountains ghats weekend scenic', 'hills', 'Jun-Feb', ['Temghar Dam|lake', 'Khadakwasla Dam|lake', 'Sinhagad|historical', 'Varasgaon Dam|lake', 'Panshet Dam|lake']],
  ['Panaji', 'Goa (Panaji)', 'Goa', 'coastal food history photography', 'coastal', 'Nov-Mar', ['Basilica of Bom Jesus|historical', 'Fort Aguada|historical', 'Chapora Fort|historical', 'Dona Paula|viewpoint', 'Anjuna|beach', 'Reis Magos Fort|historical', 'Fontainhas, Goa|cultural', 'Dudhsagar Falls|waterfall']],
  ['Saputara', 'Saputara', 'Gujarat', 'mountains ghats weekend nature peaceful', 'hills', 'Jul-Mar', ['Hatgad Fort|historical', 'Hatgad|historical', 'Gira Waterfalls|waterfall', 'Gira Falls|waterfall', 'Vansda National Park|wildlife', 'Saptashrungi|cultural']],
  ['Dholavira', 'Dholavira & White Rann', 'Gujarat', 'history desert photography adventure peaceful', 'desert', 'Nov-Feb', ['Khadir Bet|viewpoint', 'Wood Fossil Park, Dholavira|nature', 'Great Rann of Kutch|nature']],
  ['Mount Abu', 'Mount Abu', 'Rajasthan', 'mountains nature history peaceful', 'hills', 'Oct-Mar', ['Dilwara Temples|historical', 'Nakki Lake|lake', 'Guru Shikhar|viewpoint', 'Achalgarh|historical', 'Mount Abu Wildlife Sanctuary|wildlife']],
  ['Udaipur', 'Udaipur', 'Rajasthan', 'history photography food peaceful', 'hills', 'Oct-Mar', ['City Palace, Udaipur|historical', 'Lake Pichola|lake', 'Monsoon Palace|viewpoint', 'Fateh Sagar Lake|lake', 'Saheliyon-ki-Bari|garden', 'Eklingji|cultural', 'Haldighati|historical']],
  ['Kumbhalgarh', 'Kumbhalgarh', 'Rajasthan', 'history mountains scenic peaceful', 'hills', 'Oct-Mar', ['Kumbhalgarh Wildlife Sanctuary|wildlife', 'Ranakpur Jain temple|historical', 'Rajsamand Lake|lake', 'Muchhal Mahavir Temple|cultural']],
  ['Jaisalmer', 'Jaisalmer', 'Rajasthan', 'desert history photography adventure', 'desert', 'Nov-Feb', ['Jaisalmer Fort|historical', 'Patwon Ki Haveli|historical', 'Gadisar Lake|lake', 'Bada Bagh|historical', 'Kuldhara|historical', 'Desert National Park|wildlife']],
  ['Pushkar', 'Pushkar', 'Rajasthan', 'desert spiritual photography food weekend', 'desert', 'Oct-Mar', ['Pushkar Lake|lake', 'Brahma Temple, Pushkar|cultural', 'Taragarh Fort, Ajmer|historical', 'Ana Sagar Lake|lake', 'Ajmer Sharif Dargah|cultural']],
  ['Lansdowne, India', 'Lansdowne', 'Uttarakhand', 'mountains ghats peaceful weekend nature', 'hills', 'Sep-Jun', ['Tarkeshwar Mahadev Temple|cultural', 'Tarkeshwar Mahadev|cultural', 'Kanvashram|cultural', 'Jim Corbett National Park|wildlife']],
  ['Lansdowne, Uttarakhand', 'Lansdowne', 'Uttarakhand', 'mountains ghats peaceful weekend nature', 'hills', 'Sep-Jun', ['Tarkeshwar Mahadev Temple|cultural', 'Tarkeshwar Mahadev|cultural', 'Kanvashram|cultural']],
  ['Rishikesh', 'Rishikesh', 'Uttarakhand', 'mountains adventure spiritual nature weekend', 'hills', 'Sep-Jun', ['Lakshman Jhula|viewpoint', 'Ram Jhula|viewpoint', 'Neelkanth Mahadev Temple|cultural', 'Triveni Ghat|cultural', 'Beatles Ashram|historical', 'Kunjapuri Devi Temple|viewpoint', 'Vashishtha Cave|cultural']],
  ['Nainital', 'Nainital', 'Uttarakhand', 'mountains ghats nature photography', 'hills', 'Mar-Nov', ['Nainital Lake|lake', 'Naini Lake|lake', 'Naina Devi Temple, Nainital|cultural', 'Naina Peak|viewpoint', 'Bhimtal Lake|lake', 'Sattal|lake', 'Kainchi Dham|cultural', 'Tiffin Top|viewpoint']],
  ['Mussoorie', 'Mussoorie', 'Uttarakhand', 'mountains ghats weekend waterfalls', 'hills', 'Mar-Nov', ['Kempty Falls|waterfall', 'Gun Hill, Mussoorie|viewpoint', 'Landour|viewpoint', 'Lal Tibba|viewpoint', 'George Everest House|historical', 'Dhanaulti|viewpoint', 'Robber\'s Cave, India|nature']],
  ['Chopta', 'Chopta', 'Uttarakhand', 'mountains adventure peaceful nature', 'high-mountain', 'Apr-Nov', ['Tungnath|cultural', 'Chandrashila|adventure', 'Deoria Tal|lake', 'Deoriatal|lake', 'Ukhimath|cultural', 'Kedarnath Wildlife Sanctuary|wildlife']],
  ['Shimla', 'Shimla', 'Himachal Pradesh', 'mountains ghats history nature', 'hills', 'Mar-Nov', ['Jakhu Temple|viewpoint', 'The Ridge, Shimla|viewpoint', 'Kufri|viewpoint', 'Christ Church, Shimla|historical', 'Rashtrapati Niwas|historical', 'Viceregal Lodge (Shimla)|historical', 'Naldehra|nature', 'Chail, Himachal Pradesh|viewpoint']],
  ['Manali, Himachal Pradesh', 'Manali', 'Himachal Pradesh', 'mountains ghats adventure nature scenic', 'high-mountain', 'Apr-Oct', ['Hidimba Devi Temple|cultural', 'Solang Valley|adventure', 'Atal Tunnel|viewpoint', 'Rohtang Pass|viewpoint', 'Naggar|historical', 'Naggar Castle|historical', 'Vashisht, Himachal Pradesh|cultural', 'Jogini Falls|waterfall', 'Bhrigu Lake|adventure']],
  ['Tirthan Valley', 'Tirthan Valley', 'Himachal Pradesh', 'mountains peaceful nature adventure', 'high-mountain', 'Mar-Nov', ['Great Himalayan National Park|wildlife', 'Jalori Pass|viewpoint', 'Chehni Kothi|historical', 'Serolsar Lake|lake', 'Shringi Rishi Temple|cultural']],
  ['Kaza, Himachal Pradesh', 'Spiti Valley (Kaza)', 'Himachal Pradesh', 'mountains adventure peaceful photography', 'high-mountain', 'Jun-Sep', ['Key Monastery|cultural', 'Kye Monastery|cultural', 'Kibber|viewpoint', 'Dhankar Gompa|cultural', 'Dhankar Monastery|cultural', 'Tabo Monastery|cultural', 'Hikkim|viewpoint', 'Chandra Taal|lake']],
  ['McLeod Ganj', 'McLeod Ganj', 'Himachal Pradesh', 'mountains peaceful spiritual nature', 'hills', 'Mar-Nov', ['Bhagsunag|waterfall', 'Triund|adventure', 'Kangra Fort|historical', 'St. John in the Wilderness|historical', 'Dal Lake, Himachal Pradesh|lake', 'Norbulingka Institute|cultural', 'Masroor Temples|historical']],
  ['Leh', 'Leh', 'Ladakh', 'mountains adventure photography peaceful', 'high-mountain', 'Jun-Sep', ['Leh Palace|historical', 'Shanti Stupa, Ladakh|viewpoint', 'Thikse Monastery|cultural', 'Hemis Monastery|cultural', 'Khardung La|viewpoint', 'Magnetic Hill (India)|viewpoint', 'Shey Monastery|cultural', 'Spituk Gompa|cultural', 'Alchi Monastery|cultural']],
  ['Orchha', 'Orchha', 'Madhya Pradesh', 'history peaceful photography', 'plains', 'Oct-Mar', ['Orchha Fort complex|historical', 'Orchha Fort|historical', 'Jahangir Mahal, Orchha|historical', 'Ram Raja Temple|cultural', 'Chaturbhuj Temple, Orchha|historical', 'Jhansi Fort|historical']],
  ['Pachmarhi', 'Pachmarhi', 'Madhya Pradesh', 'mountains nature waterfalls peaceful', 'hills', 'Oct-Jun', ['Dhupgarh|viewpoint', 'Pandav caves, Pachmarhi|historical', 'Silver Fall|waterfall', 'Bee Falls|waterfall', 'Satpura National Park|wildlife', 'Chauragarh|cultural', 'Pachmarhi Biosphere Reserve|nature']],
  ['Mandu, Madhya Pradesh', 'Mandu', 'Madhya Pradesh', 'history peaceful photography weekend', 'hills', 'Jul-Mar', ['Jahaz Mahal|historical', 'Rani Roopmati Pavilion|viewpoint', 'Bagh Caves|historical', 'Hoshang Shah\'s Tomb|historical', 'Maheshwar|historical']],
  ['Darjeeling', 'Darjeeling', 'West Bengal', 'mountains ghats nature photography food', 'hills', 'Oct-May', ['Tiger Hill, Darjeeling|viewpoint', 'Batasia Loop|viewpoint', 'Ghum Monastery|cultural', 'Peace Pagoda, Darjeeling|cultural', 'Padmaja Naidu Himalayan Zoological Park|wildlife', 'Mirik|lake', 'Sandakphu|adventure']],
  ['Digha', 'Digha', 'West Bengal', 'coastal weekend food', 'coastal', 'Oct-Mar', ['Mandarmani|beach', 'Shankarpur|beach', 'Talsari Beach|beach', 'Tajpur, West Bengal|beach', 'Chandaneswar|cultural']],
  ['Puri', 'Puri', 'Odisha', 'coastal spiritual history food photography', 'coastal', 'Oct-Feb', ['Konark Sun Temple|historical', 'Jagannath Temple, Puri|cultural', 'Chilika Lake|lake', 'Chandrabhaga beach|beach', 'Raghurajpur|cultural', 'Pipili|cultural']],
  ['Daringbadi', 'Daringbadi', 'Odisha', 'mountains peaceful nature waterfalls', 'hills', 'Oct-Feb', ['Putudi Waterfall|waterfall', 'Belghar Sanctuary|wildlife', 'Mandasaru|nature']],
  ['Cherrapunji', 'Sohra (Cherrapunji)', 'Meghalaya', 'mountains waterfalls nature adventure', 'hills', 'Oct-May', ['Nohkalikai Falls|waterfall', 'Seven Sisters Waterfalls|waterfall', 'Nohsngithiang Falls|waterfall', 'Mawsmai Cave|nature', 'Dainthlen Falls|waterfall', 'Living root bridge|nature', 'Mawlynnong|cultural', 'Elephant Falls|waterfall', 'Umiam Lake|lake', 'Dawki|viewpoint']],
  ['Tawang', 'Tawang', 'Arunachal Pradesh', 'mountains adventure peaceful spiritual', 'high-mountain', 'Mar-Oct', ['Tawang Monastery|cultural', 'Sela Pass|viewpoint', 'Nuranang Falls|waterfall', 'Bum La Pass|viewpoint', 'Madhuri Lake|lake']],
  ['Gangtok', 'Gangtok', 'Sikkim', 'mountains ghats nature spiritual', 'high-mountain', 'Mar-Nov', ['Rumtek Monastery|cultural', 'Lake Tsomgo|lake', 'Tsomgo Lake|lake', 'Nathu La|viewpoint', 'Enchey Monastery|cultural', 'Banjhakri Falls|waterfall']],
];

const UA = { 'User-Agent': 'ZUII-catalogue-builder/0.1' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function api(host: string, params: Record<string, string>) {
  const url = `https://${host}/w/api.php?${new URLSearchParams({ format: 'json', formatversion: '2', ...params })}`;
  for (let i = 0; i < 8; i++) {
    const r = await fetch(url, { headers: UA });
    if (r.ok) return r.json() as Promise<any>;
    await sleep(Math.max(Number(r.headers.get('retry-after') ?? 0) * 1000, 5000 * (i + 1)));
  }
  throw new Error('Wikipedia unavailable: ' + url);
}

interface Page { title: string; lat: number; lng: number; extract: string; file?: string }
async function fetchPages(titles: string[]) {
  const out = new Map<string, Page>();
  for (let i = 0; i < titles.length; i += 20) {
    const batch = titles.slice(i, i + 20);
    const j = await api('en.wikipedia.org', {
      action: 'query', prop: 'coordinates|pageimages|extracts', exintro: '1', explaintext: '1', exsentences: '2',
      exlimit: '20', colimit: '50', pilimit: '50', piprop: 'name', redirects: '1', titles: batch.join('|'),
    });
    const alias = new Map<string, string>();
    for (const r of [...(j.query.normalized ?? []), ...(j.query.redirects ?? [])]) alias.set(r.from, r.to);
    const pages = new Map<string, any>(j.query.pages.map((p: any) => [p.title, p]));
    for (const t of batch) {
      let k = t;
      for (let n = 0; n < 4 && alias.has(k); n++) k = alias.get(k)!;
      const p = pages.get(k), c = p?.coordinates?.[0];
      if (!p || p.missing || !c) continue;
      out.set(t, { title: p.title, lat: c.lat, lng: c.lon, extract: (p.extract ?? '').replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim(), file: p.pageimage });
    }
    process.stdout.write('.');
    await sleep(2500);
  }
  return out;
}

const strip = (h = '') => h.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, 80);
async function fetchImages(files: string[]) {
  const out = new Map<string, any>();
  for (let i = 0; i < files.length; i += 40) {
    const j = await api('commons.wikimedia.org', {
      action: 'query', prop: 'imageinfo', iiprop: 'url|extmetadata|size', iiurlwidth: '1280',
      iiextmetadatafilter: 'Artist|LicenseShortName', titles: files.slice(i, i + 40).map((f) => 'File:' + f).join('|'),
    });
    const alias = new Map<string, string>((j.query.normalized ?? []).map((n: any) => [n.to, n.from]));
    for (const p of j.query.pages) {
      const ii = p.imageinfo?.[0];
      if (!ii?.extmetadata?.LicenseShortName) continue; // no licence on record: do not use the photo
      if (/\.(svg|gif|tiff?)$/i.test(p.title) || ii.width < 500) continue;
      const from = (alias.get(p.title) ?? p.title).replace(/^File:/, '');
      out.set(from.replace(/ /g, '_'), {
        url: (ii.thumburl ?? ii.url).split('?')[0], credit: strip(ii.extmetadata.Artist?.value) || 'Wikimedia Commons',
        license: strip(ii.extmetadata.LicenseShortName.value), source: ii.descriptionurl, landscape: ii.width >= ii.height,
      });
    }
    process.stdout.write('+');
    await sleep(2500);
  }
  return out;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const pages = await fetchPages([...new Set(ROWS.flatMap((r) => [r[0], ...r[6].map((a) => a.split('|')[0])]))]);
const images = await fetchImages([...new Set([...pages.values()].map((p) => p.file).filter(Boolean) as string[])]);
const img = (p?: Page) => (p?.file ? images.get(p.file.replace(/ /g, '_')) : undefined);

const dropped: string[] = [];
const seen = new Set<string>();
const destinations = [];
for (const [title, name, region, tags, terrain, best, atts] of ROWS) {
  const p = pages.get(title);
  if (!p || seen.has(slug(name))) { if (!p) dropped.push(`DEST ${title}`); continue; }
  const attractions: any[] = [];
  for (const a of atts) {
    const [t, category, label] = a.split('|');
    const ap = pages.get(t);
    if (!ap) { dropped.push(`${name}: ${t}`); continue; }
    const km = haversineKm(p, ap);
    if (km > 75) { dropped.push(`${name}: ${t} (${Math.round(km)} km away)`); continue; }
    if (ap.title === p.title || attractions.some((x) => x.wiki === ap.title || (haversineKm(x, ap) < 0.05 && x.category === category))) continue;
    attractions.push({
      id: slug(ap.title), name: label ?? t.replace(/\s*\(.*\)$/, '').replace(/, (Kodaikanal|Ooty|Coonoor|Yercaud|Hampi|Srirangapatna|Lepakshi|Pondicherry|Gokarna|Badami|Wayanad|Warangal|Udaipur|Pushkar|Ajmer|Nainital|Mussoorie|Shimla|Himachal Pradesh|Orchha|Pachmarhi|Darjeeling|Puri|Goa|Ladakh|India|Kanyakumari|Dholavira|Ratanwadi|Kolli Hills|Srisailam|Thiruvananthapuram|West Bengal|Ananthagiri)$/, ''),
      category, lat: ap.lat, lng: ap.lng, description: ap.extract, image: img(ap), wiki: ap.title, source: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(ap.title.replace(/ /g, '_')),
    });
  }
  const own = img(p);
  const image = own?.landscape ? own : attractions.find((a) => a.image?.landscape)?.image ?? own ?? attractions.find((a) => a.image)?.image;
  if (!attractions.length) { dropped.push(`DEST ${name}: no verified attractions`); continue; }
  seen.add(slug(name));
  destinations.push({ id: slug(name), name, region, country: 'India', lat: p.lat, lng: p.lng, tags: tags.split(' '), terrain, bestMonths: best, description: p.extract, image, attractions, source: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(p.title.replace(/ /g, '_')) });
}
writeFileSync(new URL('../server/data/destinations.json', import.meta.url), JSON.stringify({ builtAt: new Date().toISOString().slice(0, 10), licence: 'Text: Wikipedia, CC BY-SA 4.0. Photos: Wikimedia Commons, individual licences recorded per image.', destinations }, null, 1));
console.log(`\n${destinations.length} destinations, ${destinations.reduce((n, d) => n + d.attractions.length, 0)} attractions, ${destinations.filter((d) => !d.image).length} without photo`);
console.log('Fewest attractions:', destinations.filter((d) => d.attractions.length < 3).map((d) => `${d.name}(${d.attractions.length})`).join(', '));
console.log('Dropped as unverifiable:\n ' + dropped.join('\n '));
