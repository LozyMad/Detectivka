const database=require('./playerDatabase');
module.exports=require('./roomActivity').createRoomActivity({...database,applications:require('./scenarioApplications')});
